import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import makeWASocket, { BufferJSON, Browsers, DisconnectReason, initAuthCreds, proto, type AuthenticationState, type WASocket } from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import pino from 'pino';

type ConnectionState='needs_key'|'disconnected'|'connecting'|'qr'|'open'|'reconnecting'|'logged_out'|'error';
type MessageInput={tenantId:string;jid:string;messageId:string;name:string;direction:'incoming'|'outgoing';text:string;sentAt:string};
type AuthData={creds:any;keys:Record<string,Record<string,any>>};
type RecordState={state:ConnectionState;qr:string|null;qrExpires:number|null;phone:string|null;socket?:WASocket;manualStop:boolean;attempt:number;retryTimer?:NodeJS.Timeout;error?:string};
const silentLogger=pino({level:'silent'});

export function encryptTenantBlob(master:Buffer,tenantId:string,plain:string){
  const key=crypto.createHmac('sha256',master).update(`vitrina-atlas/whatsapp/${tenantId}`).digest();
  const nonce=crypto.randomBytes(12);const cipher=crypto.createCipheriv('aes-256-gcm',key,nonce);cipher.setAAD(Buffer.from(tenantId));
  const encrypted=Buffer.concat([cipher.update(plain,'utf8'),cipher.final()]);
  return JSON.stringify({v:1,nonce:nonce.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:encrypted.toString('base64')});
}
export function decryptTenantBlob(master:Buffer,tenantId:string,blob:string){
  const envelope=JSON.parse(blob);if(envelope?.v!==1)throw new Error('Versión de sesión cifrada no compatible.');
  const key=crypto.createHmac('sha256',master).update(`vitrina-atlas/whatsapp/${tenantId}`).digest();
  const decipher=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(envelope.nonce,'base64'));decipher.setAAD(Buffer.from(tenantId));decipher.setAuthTag(Buffer.from(envelope.tag,'base64'));
  return Buffer.concat([decipher.update(Buffer.from(envelope.data,'base64')),decipher.final()]).toString('utf8');
}

export class WhatsAppHub {
  private readonly root:string;
  private readonly master:Buffer|null;
  private readonly connections=new Map<string,RecordState>();
  private readonly starts=new Map<string,number[]>();
  private readonly sends=new Map<string,number[]>();
  private readonly onMessage:(message:MessageInput)=>Promise<void>;
  constructor(dataDir:string,key:string|undefined,onMessage:(message:MessageInput)=>Promise<void>){
    this.root=path.join(dataDir,'whatsapp-sessions');
    this.master=key&&/^[a-f0-9]{64}$/i.test(key)?Buffer.from(key,'hex'):null;
    this.onMessage=onMessage;
  }
  configured(){return Boolean(this.master)}
  status(tenantId:string,includeQR=false){
    const row=this.connections.get(tenantId);
    const expiredQr=row?.state==='qr'&&(!row.qrExpires||row.qrExpires<=Date.now());return {configured:this.configured(),state:this.master?(expiredQr?'connecting':row?.state||'disconnected'):'needs_key',phone:row?.phone||null,qr:includeQR&&row?.qrExpires&&row.qrExpires>Date.now()?row.qr:null,qrExpiresAt:includeQR?row?.qrExpires||null:null,error:row?.error||null,official:false,notice:'Baileys es una conexión no oficial a WhatsApp Web; WhatsApp puede cambiar el protocolo, desconectar la sesión o restringir el número.'};
  }
  private folder(tenantId:string){if(!/^[a-f0-9-]{36}$/i.test(tenantId))throw new Error('Identificador de comercio no válido.');return path.join(this.root,tenantId)}
  private async loadAuth(tenantId:string):Promise<AuthData>{
    const file=path.join(this.folder(tenantId),'auth.enc');
    try{return JSON.parse(decryptTenantBlob(this.master!,tenantId,await fs.readFile(file,'utf8')),BufferJSON.reviver)}
    catch(e:any){if(e.code==='ENOENT')return{creds:initAuthCreds(),keys:{}};throw e}
  }
  private async saveAuth(tenantId:string,data:AuthData){
    const folder=this.folder(tenantId);await fs.mkdir(folder,{recursive:true,mode:0o700});await fs.chmod(folder,0o700);
    const target=path.join(folder,'auth.enc');const tmp=target+'.'+process.pid+'.tmp';
    await fs.writeFile(tmp,encryptTenantBlob(this.master!,tenantId,JSON.stringify(data,BufferJSON.replacer)),{mode:0o600});await fs.rename(tmp,target);await fs.chmod(target,0o600);
  }
  private async authState(tenantId:string){
    const data=await this.loadAuth(tenantId);
    const state:AuthenticationState={creds:data.creds,keys:{
      get:async(type,ids)=>{const values:Record<string,any>={};for(const id of ids){const value=data.keys[type]?.[id];if(value!==undefined)values[id]=type==='app-state-sync-key'&&value?proto.Message.AppStateSyncKeyData.fromObject(value):value;}return values;},
      set:async(items)=>{for(const [type,bucket] of Object.entries(items)){data.keys[type]??={};for(const [id,value] of Object.entries(bucket||{})){if(value===null)delete data.keys[type][id];else data.keys[type][id]=value;}}await this.saveAuth(tenantId,data);},
      clear:async()=>{data.keys={};await this.saveAuth(tenantId,data);},
      list:async function*(type){for(const [id,value]of Object.entries(data.keys[type]||{}))yield[id,type==='app-state-sync-key'&&value?proto.Message.AppStateSyncKeyData.fromObject(value):value] as const;},
      listIds:async function*(type){for(const id of Object.keys(data.keys[type]||{}))yield id;}
    }};
    return{state,saveCreds:async()=>this.saveAuth(tenantId,data)};
  }
  async connect(tenantId:string){
    if(!this.master)throw Object.assign(new Error('Falta WHATSAPP_SESSION_KEY de 64 caracteres hexadecimales en el entorno seguro.'),{status:503});
    const existing=this.connections.get(tenantId);if(existing?.state==='qr'&&(!existing.qrExpires||existing.qrExpires<=Date.now())){existing.qr=null;existing.qrExpires=null;existing.state='connecting';}if(existing?.state==='open'||existing?.state==='qr'||existing?.state==='connecting')return this.status(tenantId,true);if(existing?.state==='logged_out')throw Object.assign(new Error('Desvincula la sesión cerrada antes de generar un QR nuevo.'),{status:409});
    const now=Date.now();const recent=(this.starts.get(tenantId)||[]).filter(t=>now-t<10*60_000);if(recent.length>=5)throw Object.assign(new Error('Límite temporal de intentos. Espera unos minutos antes de volver a conectar.'),{status:429});recent.push(now);this.starts.set(tenantId,recent);
    const row:RecordState={state:'connecting',qr:null,qrExpires:null,phone:null,manualStop:false,attempt:0};this.connections.set(tenantId,row);
    await this.openSocket(tenantId,row);
    return this.status(tenantId,true);
  }
  private async openSocket(tenantId:string,row:RecordState){
    try{
      const {state,saveCreds}=await this.authState(tenantId);
      const socket=makeWASocket({auth:state,logger:silentLogger,browser:Browsers.macOS('Chrome'),printQRInTerminal:false,syncFullHistory:false,markOnlineOnConnect:false});
      row.socket=socket;row.state='connecting';row.error=undefined;
      socket.ev.on('creds.update',()=>{void saveCreds().catch(()=>{row.error='No se pudo guardar cifrada la sesión.';row.state='error';});});
      socket.ev.on('connection.update',update=>{
        if(this.connections.get(tenantId)!==row)return;
        if(update.qr){row.qr=null;row.qrExpires=Date.now()+60_000;void QRCode.toDataURL(update.qr,{width:256,margin:2,errorCorrectionLevel:'M'}).then(qr=>{if(this.connections.get(tenantId)===row){row.qr=qr;row.state='qr';}}).catch(()=>{row.state='error';row.error='No se pudo preparar el QR.';});}
        if(update.connection==='open'){row.state='open';row.qr=null;row.qrExpires=null;row.phone=String(socket.user?.id||'').split(':')[0].split('@')[0]||null;row.attempt=0;row.error=undefined;}
        if(update.connection==='close'){
          const code=(update.lastDisconnect?.error as any)?.output?.statusCode;row.socket=undefined;
          if(row.manualStop)return;
          if(code===DisconnectReason.loggedOut){row.state='logged_out';row.qr=null;row.error='WhatsApp cerró la sesión. Desvincula el dispositivo y vuelve a escanear el QR.';return;}
          row.state='reconnecting';row.qr=null;row.attempt=Math.min(row.attempt+1,8);const wait=Math.min(30_000,1000*2**(row.attempt-1));
          clearTimeout(row.retryTimer);row.retryTimer=setTimeout(()=>{if(this.connections.get(tenantId)===row&&!row.manualStop)void this.openSocket(tenantId,row);},wait);
        }
      });
      socket.ev.on('messages.upsert',event=>{for(const message of event.messages||[])void this.receive(tenantId,message);});
    }catch(e:any){row.state='error';row.error=e?.message?.slice(0,180)||'No se pudo iniciar WhatsApp.';throw Object.assign(new Error('No se pudo iniciar la conexión Baileys.'),{status:502});}
  }
  private async receive(tenantId:string,message:any){
    const jid=String(message?.key?.remoteJid||'');const messageId=String(message?.key?.id||'');if(!jid||!messageId||jid.endsWith('@g.us')||jid==='status@broadcast')return;
    if(!jid.endsWith('@s.whatsapp.net')&&!jid.endsWith('@lid'))return;
    const content=message.message||{};const text=String(content.conversation||content.extendedTextMessage?.text||content.imageMessage?.caption||content.videoMessage?.caption||content.documentMessage?.caption||'').trim();
    if(!text)return;
    try{await this.onMessage({tenantId,jid,messageId,name:String(message.pushName||jid.split('@')[0]).slice(0,100),direction:message.key.fromMe?'outgoing':'incoming',text:text.slice(0,4000),sentAt:new Date(Number(message.messageTimestamp||Math.floor(Date.now()/1000))*1000).toISOString()});}catch{}
  }
  async send(tenantId:string,jid:string,text:string){const row=this.connections.get(tenantId);if(!row||row.state!=='open'||!row.socket)throw Object.assign(new Error('WhatsApp no está conectado para este comercio.'),{status:409});const now=Date.now();const recent=(this.sends.get(tenantId)||[]).filter(t=>now-t<60_000);if(recent.length>=20)throw Object.assign(new Error('Límite de seguridad: máximo 20 mensajes salientes por minuto por comercio.'),{status:429});recent.push(now);this.sends.set(tenantId,recent);return row.socket.sendMessage(jid,{text});}
  async disconnect(tenantId:string){const row=this.connections.get(tenantId);if(!row)return this.status(tenantId);row.manualStop=true;clearTimeout(row.retryTimer);row.qr=null;row.qrExpires=null;try{await row.socket?.end(undefined);}catch{}row.socket=undefined;row.state='disconnected';row.phone=null;return this.status(tenantId);}
  async logout(tenantId:string){const row=this.connections.get(tenantId);if(row){row.manualStop=true;clearTimeout(row.retryTimer);try{await row.socket?.logout('Owner requested logout');}catch{}row.socket=undefined;row.state='logged_out';row.qr=null;row.phone=null;}await fs.rm(this.folder(tenantId),{recursive:true,force:true});this.connections.delete(tenantId);return this.status(tenantId);}
  async resumeExisting(){if(!this.master)return;await fs.mkdir(this.root,{recursive:true,mode:0o700});await fs.chmod(this.root,0o700);const entries=await fs.readdir(this.root,{withFileTypes:true}).catch(()=>[]);for(const entry of entries){if(!entry.isDirectory()||!/^[a-f0-9-]{36}$/i.test(entry.name))continue;try{await fs.access(path.join(this.root,entry.name,'auth.enc'));const row:RecordState={state:'reconnecting',qr:null,qrExpires:null,phone:null,manualStop:false,attempt:0};this.connections.set(entry.name,row);void this.openSocket(entry.name,row).catch(()=>{});}catch{}}
  }
  async closeAll(){for(const [tenantId,row]of this.connections){row.manualStop=true;clearTimeout(row.retryTimer);try{await row.socket?.end(undefined);}catch{}this.connections.delete(tenantId);}}
}
