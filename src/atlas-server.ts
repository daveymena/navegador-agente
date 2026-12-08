import 'dotenv/config';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { WhatsAppHub } from './whatsapp.js';
import { generateSalesReply } from './sales-agent.js';

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const publicDir = path.join(root, 'public', 'atlas');
const webDir = path.join(root, 'dist', 'web');
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';
const pool = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === '1' ? { rejectUnauthorized: false } : undefined }) : null;
const localFile = path.resolve(process.env.DATA_DIR || path.join(root, 'data'), 'atlas-local.json');

type User = { id: string; email: string; passwordHash: string; tenantId: string; role: 'owner' | 'operator'; createdAt: string };
type Tenant = { id: string; name: string; plan: string; suspended: boolean; createdAt: string };
type Product = { id: string; tenantId: string; slug: string; name: string; description: string; price: number; cost: number; stock: number; imageUrl: string; variants: string[]; status: 'active' | 'draft'; source:string; demo:boolean; createdAt: string };
type Order = { id: string; tenantId: string; productId: string; customer: string; phone: string; department: string; municipality: string; address: string; quantity: number; variant: string; paymentMethod: string; channel: string; status: string; total: number; demo:boolean; createdAt: string; idempotencyKey: string };
type AtlasRecord={tenantId:string;id:string;kind:'store'|'post'|'task';data:Record<string,any>;updatedAt:string};
type WaMessage={tenantId:string;messageId:string;jid:string;name:string;direction:'incoming'|'outgoing';text:string;sentAt:string};
type SalesAgentSettings={tenantId:string;enabled:boolean;operatorControl:boolean;updatedAt:string};
type Store = { users: User[]; tenants: Tenant[]; products: Product[]; orders: Order[]; audit: {id:string;tenantId:string;actorId:string|null;action:string;details:Record<string,unknown>;createdAt:string}[]; waMessages:WaMessage[];records:AtlasRecord[];salesAgents:SalesAgentSettings[];salesAgentReplies:{tenantId:string;messageId:string}[] };
const blank = (): Store => ({ users: [], tenants: [], products: [], orders: [], audit: [], waMessages:[],records:[],salesAgents:[],salesAgentReplies:[] });
let local: Store = blank();
const sessions = new Map<string, { userId: string; expires: number }>();

async function init() {
  if (!pool) {
    try { local = JSON.parse(await fs.readFile(localFile, 'utf8')) as Store; }
    catch (e: any) { if (e.code !== 'ENOENT') throw e; await saveLocal(); }
    local.audit??=[];local.waMessages??=[];local.records??=[];local.salesAgents??=[];local.salesAgentReplies??=[];
    return;
  }
  await pool.query(`CREATE TABLE IF NOT EXISTS atlas_tenants (id text PRIMARY KEY, name text NOT NULL, plan text NOT NULL DEFAULT 'Inicial', suspended boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE IF NOT EXISTS atlas_users (id text PRIMARY KEY, email text NOT NULL UNIQUE, password_hash text NOT NULL, tenant_id text NOT NULL REFERENCES atlas_tenants(id), role text NOT NULL CHECK(role IN ('owner','operator')), created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE IF NOT EXISTS atlas_products (id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES atlas_tenants(id), slug text NOT NULL, name text NOT NULL, description text NOT NULL DEFAULT '', price integer NOT NULL CHECK(price >= 0), cost integer NOT NULL CHECK(cost >= 0), stock integer NOT NULL CHECK(stock >= 0), image_url text NOT NULL DEFAULT '', variants jsonb NOT NULL DEFAULT '[]', status text NOT NULL DEFAULT 'active', source text NOT NULL DEFAULT 'Manual', demo boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id, slug));
  ALTER TABLE atlas_products ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'Manual'; ALTER TABLE atlas_products ADD COLUMN IF NOT EXISTS demo boolean NOT NULL DEFAULT false;
  CREATE TABLE IF NOT EXISTS atlas_orders (id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES atlas_tenants(id), product_id text NOT NULL REFERENCES atlas_products(id), customer text NOT NULL, phone text NOT NULL, department text NOT NULL, municipality text NOT NULL, address text NOT NULL, quantity integer NOT NULL CHECK(quantity > 0), variant text NOT NULL DEFAULT '', payment_method text NOT NULL DEFAULT 'contraentrega', channel text NOT NULL DEFAULT 'Tienda', status text NOT NULL DEFAULT 'Pendiente de confirmación', total integer NOT NULL CHECK(total >= 0), demo boolean NOT NULL DEFAULT false, idempotency_key text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id, idempotency_key));
  ALTER TABLE atlas_orders ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'contraentrega'; ALTER TABLE atlas_orders ADD COLUMN IF NOT EXISTS demo boolean NOT NULL DEFAULT false;
  CREATE INDEX IF NOT EXISTS atlas_products_tenant_idx ON atlas_products(tenant_id, created_at DESC); CREATE UNIQUE INDEX IF NOT EXISTS atlas_products_slug_global_idx ON atlas_products(slug); CREATE INDEX IF NOT EXISTS atlas_orders_tenant_idx ON atlas_orders(tenant_id, created_at DESC); CREATE TABLE IF NOT EXISTS atlas_audit (id text PRIMARY KEY,tenant_id text NOT NULL REFERENCES atlas_tenants(id),actor_id text,action text NOT NULL,details jsonb NOT NULL DEFAULT '{}',created_at timestamptz NOT NULL DEFAULT now()); CREATE TABLE IF NOT EXISTS atlas_jobs (id text PRIMARY KEY,tenant_id text NOT NULL REFERENCES atlas_tenants(id),type text NOT NULL,payload jsonb NOT NULL DEFAULT '{}',status text NOT NULL DEFAULT 'queued',message text,run_at timestamptz NOT NULL DEFAULT now(),created_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz); CREATE INDEX IF NOT EXISTS atlas_jobs_queue_idx ON atlas_jobs(status,run_at); CREATE TABLE IF NOT EXISTS atlas_records (tenant_id text NOT NULL REFERENCES atlas_tenants(id),id text NOT NULL,kind text NOT NULL CHECK(kind IN ('store','post','task')),data jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(tenant_id,id)); CREATE TABLE IF NOT EXISTS atlas_whatsapp_messages (tenant_id text NOT NULL REFERENCES atlas_tenants(id),wa_message_id text NOT NULL,jid text NOT NULL,contact_name text NOT NULL,direction text NOT NULL CHECK(direction IN ('incoming','outgoing')),body text NOT NULL,sent_at timestamptz NOT NULL,PRIMARY KEY(tenant_id,wa_message_id)); CREATE INDEX IF NOT EXISTS atlas_whatsapp_messages_conversation_idx ON atlas_whatsapp_messages(tenant_id,jid,sent_at); CREATE TABLE IF NOT EXISTS atlas_sales_agent_settings(tenant_id text PRIMARY KEY REFERENCES atlas_tenants(id),enabled boolean NOT NULL DEFAULT false,operator_control boolean NOT NULL DEFAULT false,updated_at timestamptz NOT NULL DEFAULT now()); CREATE TABLE IF NOT EXISTS atlas_sales_agent_replies(tenant_id text NOT NULL REFERENCES atlas_tenants(id),inbound_message_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(tenant_id,inbound_message_id));`);
}
async function saveLocal() {
  await fs.mkdir(path.dirname(localFile), { recursive: true });
  const tmp = localFile + '.' + process.pid + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(local), { mode: 0o600 });
  await fs.rename(tmp, localFile);
}
const id = () => crypto.randomUUID();
async function audit(tenantId:string,actorId:string|null,action:string,details:Record<string,unknown>={}) { const entry={id:id(),tenantId,actorId,action,details,createdAt:new Date().toISOString()}; if(pool) await pool.query('INSERT INTO atlas_audit(id,tenant_id,actor_id,action,details) VALUES($1,$2,$3,$4,$5)',[entry.id,tenantId,actorId,action,JSON.stringify(details)]); else { local.audit.push(entry); await saveLocal(); } }
async function saveWhatsAppMessage(message:WaMessage){
  if(pool){await pool.query(`INSERT INTO atlas_whatsapp_messages(tenant_id,wa_message_id,jid,contact_name,direction,body,sent_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(tenant_id,wa_message_id) DO NOTHING`,[message.tenantId,message.messageId,message.jid,message.name,message.direction,message.text,message.sentAt]);}
  else{local.waMessages??=[];if(!local.waMessages.some(x=>x.tenantId===message.tenantId&&x.messageId===message.messageId)){local.waMessages.push(message);await saveLocal();}}
}
async function whatsappConversations(tenantId:string){
  if(pool){const {rows}=await pool.query(`SELECT DISTINCT ON(jid) jid,contact_name AS name,body AS text,direction,sent_at AS "sentAt" FROM atlas_whatsapp_messages WHERE tenant_id=$1 ORDER BY jid,sent_at DESC LIMIT 100`,[tenantId]);return rows.sort((a,b)=>String(b.sentAt).localeCompare(String(a.sentAt)));}
  const latest=new Map<string,WaMessage>();for(const m of local.waMessages.filter(x=>x.tenantId===tenantId).sort((a,b)=>a.sentAt.localeCompare(b.sentAt)))latest.set(m.jid,m);return [...latest.values()].sort((a,b)=>b.sentAt.localeCompare(a.sentAt)).slice(0,100).map(m=>({jid:m.jid,name:m.name,text:m.text,direction:m.direction,sentAt:m.sentAt}));
}
async function whatsappMessages(tenantId:string,jid:string){
  if(pool){const {rows}=await pool.query(`SELECT wa_message_id AS "messageId",jid,contact_name AS name,direction,body AS text,sent_at AS "sentAt" FROM atlas_whatsapp_messages WHERE tenant_id=$1 AND jid=$2 ORDER BY sent_at DESC LIMIT 200`,[tenantId,jid]);return rows.reverse();}
  return local.waMessages.filter(x=>x.tenantId===tenantId&&x.jid===jid).sort((a,b)=>a.sentAt.localeCompare(b.sentAt)).slice(-200).map(({tenantId:_tenant,...m})=>m);
}
async function salesAgentSettings(tenantId:string):Promise<SalesAgentSettings>{if(pool){const {rows}=await pool.query(`SELECT tenant_id AS "tenantId",enabled,operator_control AS "operatorControl",updated_at AS "updatedAt" FROM atlas_sales_agent_settings WHERE tenant_id=$1`,[tenantId]);return rows[0]||{tenantId,enabled:false,operatorControl:false,updatedAt:new Date(0).toISOString()};}return local.salesAgents.find(x=>x.tenantId===tenantId)||{tenantId,enabled:false,operatorControl:false,updatedAt:new Date(0).toISOString()};}
async function updateSalesAgent(tenantId:string,patch:Partial<Pick<SalesAgentSettings,'enabled'|'operatorControl'>>):Promise<SalesAgentSettings>{const old=await salesAgentSettings(tenantId);const next={...old,...patch,tenantId,updatedAt:new Date().toISOString()};if(pool)await pool.query(`INSERT INTO atlas_sales_agent_settings(tenant_id,enabled,operator_control,updated_at) VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id) DO UPDATE SET enabled=EXCLUDED.enabled,operator_control=EXCLUDED.operator_control,updated_at=EXCLUDED.updated_at`,[tenantId,next.enabled,next.operatorControl,next.updatedAt]);else{const i=local.salesAgents.findIndex(x=>x.tenantId===tenantId);if(i<0)local.salesAgents.push(next);else local.salesAgents[i]=next;await saveLocal();}return next;}
async function reserveSalesAgentReply(tenantId:string,messageId:string):Promise<boolean>{if(pool){const r=await pool.query(`INSERT INTO atlas_sales_agent_replies(tenant_id,inbound_message_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING inbound_message_id`,[tenantId,messageId]);return Boolean(r.rowCount);}local.salesAgentReplies??=[];if(local.salesAgentReplies.some(x=>x.tenantId===tenantId&&x.messageId===messageId))return false;local.salesAgentReplies.push({tenantId,messageId});if(local.salesAgentReplies.length>10000)local.salesAgentReplies=local.salesAgentReplies.slice(-5000);await saveLocal();return true;}
async function handleSalesAgentMessage(message:WaMessage){if(message.direction!=='incoming')return;const settings=await salesAgentSettings(message.tenantId);if(!settings.enabled||settings.operatorControl||whatsapp.status(message.tenantId).state!=='open')return;const available=await products(message.tenantId);const reply=generateSalesReply(message.text,available);if(!reply)return;if(!await reserveSalesAgentReply(message.tenantId,message.messageId))return;if(reply.handoff)await updateSalesAgent(message.tenantId,{operatorControl:true});try{const sent=await whatsapp.send(message.tenantId,message.jid,reply.text);await saveWhatsAppMessage({tenantId:message.tenantId,messageId:String(sent?.key?.id||crypto.randomUUID()),jid:message.jid,name:message.name,direction:'outgoing',text:reply.text,sentAt:new Date().toISOString()});await audit(message.tenantId,null,'sales_agent.reply.sent',{inboundMessageId:message.messageId,intent:reply.intent});}catch(e:any){await audit(message.tenantId,null,'sales_agent.reply.failed',{inboundMessageId:message.messageId,intent:reply.intent,error:String(e?.message||'send failed').slice(0,120)});}}
let whatsapp:WhatsAppHub;
function hashPassword(password: string, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function verifyPassword(password: string, stored: string) {
  const [salt, expected] = stored.split(':');
  const actual = Buffer.from(crypto.scryptSync(password, salt, 64).toString('hex'), 'hex');
  const target = Buffer.from(expected || '', 'hex');
  return actual.length === target.length && crypto.timingSafeEqual(actual, target);
}
function slugify(s: string) { return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 55) || 'producto'; }
function json(res: http.ServerResponse, status: number, data: unknown) { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(JSON.stringify(data)); }
function fail(res: http.ServerResponse, status: number, error: string) { json(res, status, { error }); }
async function body(req: http.IncomingMessage) {
  let raw = ''; for await (const chunk of req) { raw += chunk; if (raw.length > 100_000) throw new Error('La solicitud es demasiado grande.'); }
  if (!raw) return {} as any;
  try { return JSON.parse(raw); } catch { throw new Error('El formato enviado no es válido.'); }
}
function validUuid(s:string){return /^[a-f0-9-]{36}$/i.test(s)}
function cookie(req: http.IncomingMessage) { return /(?:^|;\s*)atlas_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1]; }
async function current(req: http.IncomingMessage) {
  const token = cookie(req); const session = token && sessions.get(token);
  if (!session || session.expires <= Date.now()) { if (token) sessions.delete(token); return null; }
  if (pool) {
    const { rows } = await pool.query(`SELECT u.id,u.email,u.tenant_id AS "tenantId",u.role,t.name AS "tenantName",t.plan,t.suspended FROM atlas_users u JOIN atlas_tenants t ON t.id=u.tenant_id WHERE u.id=$1`, [session.userId]);
    return rows[0] || null;
  }
  const user = local.users.find(u => u.id === session.userId); const tenant = local.tenants.find(t => t.id === user?.tenantId);
  return user && tenant ? { id: user.id, email: user.email, tenantId: tenant.id, role: user.role, tenantName: tenant.name, plan: tenant.plan, suspended: tenant.suspended } : null;
}
function signedIn(res: http.ServerResponse, userId: string) {
  const token = crypto.randomBytes(32).toString('hex'); sessions.set(token, { userId, expires: Date.now() + 1000 * 60 * 60 * 24 * 14 });
  res.setHeader('Set-Cookie', `atlas_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=1209600${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
}
async function register(input: any) {
  const email = String(input.email || '').trim().toLowerCase(); const password = String(input.password || ''); const storeName = String(input.storeName || '').trim();
  if (email.length>254 || !/^\S+@\S+\.\S+$/.test(email) || password.length < 10 || password.length > 128 || storeName.length < 2 || storeName.length > 80) throw Object.assign(new Error('Usa un correo válido, nombre de tienda y contraseña de al menos 10 caracteres.'), { status: 400 });
  const user: User = { id: id(), email, passwordHash: hashPassword(password), tenantId: id(), role: 'owner', createdAt: new Date().toISOString() };
  const tenant: Tenant = { id: user.tenantId, name: storeName, plan: 'Inicial', suspended: false, createdAt: new Date().toISOString() };
  if (pool) {
    const client = await pool.connect(); try { await client.query('BEGIN'); await client.query('INSERT INTO atlas_tenants(id,name) VALUES($1,$2)', [tenant.id, tenant.name]); await client.query('INSERT INTO atlas_users(id,email,password_hash,tenant_id,role) VALUES($1,$2,$3,$4,$5)', [user.id,user.email,user.passwordHash,user.tenantId,user.role]); await client.query('COMMIT'); } catch (e:any) { await client.query('ROLLBACK'); if(e.code==='23505') throw Object.assign(new Error('Ya existe una cuenta con ese correo.'),{status:409}); throw e; } finally { client.release(); }
  } else {
    if (local.users.some(u => u.email === email)) throw Object.assign(new Error('Ya existe una cuenta con ese correo.'), { status: 409 });
    local.users.push(user); local.tenants.push(tenant); await saveLocal();
  }
  await audit(tenant.id,user.id,'account.created',{role:user.role});
  return { id: user.id, email: user.email, tenantId: tenant.id, role: user.role, tenantName: tenant.name, plan: tenant.plan, suspended: false };
}
async function login(emailRaw: string, password: string) {
  const email = String(emailRaw || '').trim().toLowerCase(); let user: any;
  if (pool) { const { rows } = await pool.query('SELECT id,email,password_hash AS "passwordHash" FROM atlas_users WHERE email=$1', [email]); user = rows[0]; }
  else user = local.users.find(u => u.email === email);
  if (!user || !verifyPassword(String(password || ''), user.passwordHash)) throw Object.assign(new Error('Correo o contraseña incorrectos.'), { status: 401 });
  return user.id as string;
}
async function products(tenantId: string): Promise<Product[]> {
  if (pool) { const { rows } = await pool.query('SELECT id,tenant_id AS "tenantId",slug,name,description,price,cost,stock,image_url AS "imageUrl",variants,status,source,demo,created_at AS "createdAt" FROM atlas_products WHERE tenant_id=$1 ORDER BY created_at DESC', [tenantId]); return rows; }
  return local.products.filter(p => p.tenantId === tenantId).sort((a,b) => b.createdAt.localeCompare(a.createdAt));
}
async function orders(tenantId: string): Promise<Order[]> {
  if (pool) { const { rows } = await pool.query('SELECT id,tenant_id AS "tenantId",product_id AS "productId",customer,phone,department,municipality,address,quantity,variant,payment_method AS "paymentMethod",channel,status,total,demo,idempotency_key AS "idempotencyKey",created_at AS "createdAt" FROM atlas_orders WHERE tenant_id=$1 ORDER BY created_at DESC', [tenantId]); return rows; }
  return local.orders.filter(o => o.tenantId === tenantId).sort((a,b) => b.createdAt.localeCompare(a.createdAt));
}
async function productBySlug(slug: string): Promise<Product | null> {
  if (pool) { const { rows } = await pool.query('SELECT id,tenant_id AS "tenantId",slug,name,description,price,cost,stock,image_url AS "imageUrl",variants,status,source,demo,created_at AS "createdAt" FROM atlas_products WHERE slug=$1 AND status=$2 LIMIT 1', [slug,'active']); return rows[0] || null; }
  return local.products.find(p => p.slug === slug && p.status === 'active') || null;
}
async function createProduct(tenantId: string, input: any): Promise<Product> {
  const name = String(input.name || '').trim(); const price = Number(input.price); const cost = Number(input.cost); const stock = Number(input.stock); const description = String(input.description || '').trim(); const imageUrl = String(input.imageUrl || '').trim();
  if (name.length < 2 || name.length > 120 || !Number.isSafeInteger(price) || price < 1 || price > 200_000_000 || !Number.isSafeInteger(cost) || cost < 0 || cost > 200_000_000 || !Number.isSafeInteger(stock) || stock < 0 || stock > 10_000_000 || description.length > 4000) throw Object.assign(new Error('Revisa nombre, precio, costo, inventario y descripción.'), { status: 400 });
  if (imageUrl) { try { const photo=new URL(imageUrl); if(photo.protocol!=='https:'||!photo.hostname||photo.username||photo.password||imageUrl.length>1000) throw new Error(); } catch { throw Object.assign(new Error('La foto debe tener una dirección HTTPS válida.'), { status: 400 }); } }
  const variantInput: string[] = Array.isArray(input.variants) ? input.variants.map((v: unknown) => String(v).trim()).filter((v: string) => Boolean(v)) : [];
  if(variantInput.length>20||variantInput.some(v=>v.length>60)) throw Object.assign(new Error('Usa hasta 20 variantes, con máximo 60 caracteres cada una.'),{status:400});
  const variants: string[] = [...new Set(variantInput)];
  const demo=input.demo===true;if(demo&&process.env.NODE_ENV==='production')throw Object.assign(new Error('Los productos de muestra están deshabilitados en producción.'),{status:403});const source=demo?'Muestra de prueba':String(input.source||'Manual').slice(0,40);
  const product: Product = { id:id(), tenantId, source, demo, slug: `${slugify(name)}-${crypto.randomBytes(8).toString('hex')}`, name, description, price, cost, stock, imageUrl, variants, status:'active', createdAt:new Date().toISOString() };
  if (pool) await pool.query('INSERT INTO atlas_products(id,tenant_id,slug,name,description,price,cost,stock,image_url,variants,status,source,demo) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)', [product.id,tenantId,product.slug,name,description,price,cost,stock,imageUrl,JSON.stringify(variants),product.status,source,demo]);
  else { local.products.push(product); await saveLocal(); }
  await audit(tenantId,null,'product.created',{productId:product.id});
  return product;
}
const departments: Record<string,string[]> = {
  Antioquia:['Medellín','Bello','Envigado','Itagüí','Rionegro','Apartadó','Turbo','Sabaneta','La Estrella','Caldas'],
  Bogotá:['Bogotá'], Cundinamarca:['Soacha','Chía','Zipaquirá','Facatativá','Girardot'],
  Valle_del_Cauca:['Cali','Palmira','Buenaventura','Tuluá','Cartago'], Atlántico:['Barranquilla','Soledad','Malambo'],
  Santander:['Bucaramanga','Floridablanca','Girón','Piedecuesta'], Bolívar:['Cartagena','Magangué','Turbaco'],
  Caldas:['Manizales','Villamaría','Chinchiná'], Risaralda:['Pereira','Dosquebradas','Santa Rosa de Cabal'],
  Tolima:['Ibagué','Espinal','Melgar'], Huila:['Neiva','Pitalito'], Nariño:['Pasto','Tumaco'], Cauca:['Popayán','Santander de Quilichao'],
  Córdoba:['Montería','Cereté'], Meta:['Villavicencio','Acacías'], Boyacá:['Tunja','Duitama','Sogamoso'],
  Norte_de_Santander:['Cúcuta','Ocaña','Villa del Rosario'], Magdalena:['Santa Marta','Ciénaga'], Cesar:['Valledupar','Aguachica'],
  Quindío:['Armenia','Calarcá'], Sucre:['Sincelejo'], La_Guajira:['Riohacha'], Chocó:['Quibdó'],
  Caquetá:['Florencia'], Casanare:['Yopal'], Arauca:['Arauca'], Putumayo:['Mocoa'], Amazonas:['Leticia'],
  Guaviare:['San José del Guaviare'], Guainía:['Inírida'], Vaupés:['Mitú'], Vichada:['Puerto Carreño'], San_Andrés_y_Providencia:['San Andrés']
};
function prettyDept(s:string){ return s.replaceAll('_',' '); }
async function createOrder(product: Product, input: any, key: string, channel: string) {
  const customer = String(input.customer || '').trim(); const phone = String(input.phone || '').replace(/[^0-9+]/g,'');
  const department = String(input.department || ''); const municipality = String(input.municipality || ''); const address = String(input.address || '').trim(); const quantity = Number(input.quantity || 1); const variant = String(input.variant || ''); const paymentMethod = String(input.paymentMethod || '');
  if (customer.length < 3 || customer.length > 100 || !/^\+?\d{10,13}$/.test(phone) || !departments[department] || !departments[department].includes(municipality) || address.length < 6 || address.length > 220 || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10 || (product.variants.length && !product.variants.includes(variant)) || !['contraentrega','transferencia'].includes(paymentMethod) || input.confirm !== true) throw Object.assign(new Error('Confirma el resumen y completa los datos con un municipio y una forma de pago válidos.'), { status: 400 });
  if (product.stock < quantity) throw Object.assign(new Error('No hay inventario suficiente para esa cantidad.'), { status: 409 });
  if(key.length>200) throw Object.assign(new Error('El identificador de pedido no es válido.'),{status:400});
  const idem = key || crypto.createHash('sha256').update(JSON.stringify([product.id,customer.toLocaleLowerCase('es-CO'),phone,department,municipality,address.toLocaleLowerCase('es-CO'),quantity,variant,paymentMethod,new Date().toISOString().slice(0,10)])).digest('hex');
  if (pool) {
    const old = await pool.query('SELECT id FROM atlas_orders WHERE tenant_id=$1 AND idempotency_key=$2', [product.tenantId,idem]); if (old.rows[0]) return { id:old.rows[0].id, duplicate:true };
    const order: Order = { id:id(), tenantId:product.tenantId, productId:product.id, customer,phone,department,municipality,address,quantity,variant,paymentMethod,channel,status:'Pendiente de confirmación',total:product.price*quantity,demo:product.demo,idempotencyKey:idem,createdAt:new Date().toISOString() };
    try { await pool.query('INSERT INTO atlas_orders(id,tenant_id,product_id,customer,phone,department,municipality,address,quantity,variant,payment_method,channel,status,total,demo,idempotency_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)', [order.id,order.tenantId,order.productId,order.customer,order.phone,order.department,order.municipality,order.address,order.quantity,order.variant,order.paymentMethod,order.channel,order.status,order.total,order.demo,order.idempotencyKey]); await audit(order.tenantId,null,'order.created',{orderId:order.id,channel:order.channel}); return { id:order.id,duplicate:false }; }
    catch (e:any) { if (e.code === '23505') { const retry=await pool.query('SELECT id FROM atlas_orders WHERE tenant_id=$1 AND idempotency_key=$2',[product.tenantId,idem]); return { id:retry.rows[0]?.id,duplicate:true }; } throw e; }
  }
  const old = local.orders.find(o => o.tenantId === product.tenantId && o.idempotencyKey === idem); if (old) return { id:old.id,duplicate:true };
  const order: Order = { id:id(),tenantId:product.tenantId,productId:product.id,customer,phone,department,municipality,address,quantity,variant,paymentMethod,channel,status:'Pendiente de confirmación',total:product.price*quantity,demo:product.demo,idempotencyKey:idem,createdAt:new Date().toISOString() };
  local.orders.push(order); await saveLocal(); await audit(product.tenantId,null,'order.created',{orderId:order.id,channel:order.channel}); return { id:order.id,duplicate:false };
}
async function records(tenantId:string,kind:AtlasRecord['kind']){if(pool){const {rows}=await pool.query('SELECT id,kind,data,updated_at AS "updatedAt" FROM atlas_records WHERE tenant_id=$1 AND kind=$2 ORDER BY updated_at DESC',[tenantId,kind]);return rows.map((r:any)=>({...r,tenantId}));}return local.records.filter(r=>r.tenantId===tenantId&&r.kind===kind).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));}
async function saveRecord(tenantId:string,kind:AtlasRecord['kind'],data:any,idValue?:string){if(!data||typeof data!=='object'||Array.isArray(data)||JSON.stringify(data).length>50_000)throw Object.assign(new Error('Contenido de registro no válido o demasiado grande.'),{status:400});const record:AtlasRecord={tenantId,id:idValue||id(),kind,data,updatedAt:new Date().toISOString()};if(pool)await pool.query(`INSERT INTO atlas_records(tenant_id,id,kind,data,updated_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,id) DO UPDATE SET data=EXCLUDED.data,updated_at=EXCLUDED.updated_at WHERE atlas_records.kind=EXCLUDED.kind`,[tenantId,record.id,kind,JSON.stringify(data),record.updatedAt]);else{local.records??=[];const old=local.records.findIndex(r=>r.tenantId===tenantId&&r.id===record.id&&r.kind===kind);if(old<0)local.records.push(record);else local.records[old]=record;await saveLocal();}return record;}
async function serveFile(res:http.ServerResponse, file:string, type:string) { try { res.writeHead(200,{'content-type':type,'cache-control':'no-cache','x-content-type-options':'nosniff'}); res.end(await fs.readFile(path.join(publicDir,file))); } catch { fail(res,404,'No se encontró la página.'); } }
async function serveWeb(req:http.IncomingMessage,res:http.ServerResponse,urlPath:string){try{const index=await fs.readFile(path.join(webDir,'index.html'));const rel=decodeURIComponent(urlPath).replace(/^\/+/, '');const candidate=path.resolve(webDir,rel);if(rel&&candidate.startsWith(webDir+path.sep)){try{const file=await fs.readFile(candidate);const ext=path.extname(candidate);const types:Record<string,string>={'.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.ico':'image/x-icon','.woff2':'font/woff2'};res.writeHead(200,{'content-type':types[ext]||'application/octet-stream','cache-control':ext==='.html'?'no-cache':'public, max-age=31536000, immutable','x-content-type-options':'nosniff'});return res.end(file);}catch{}}res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-cache','x-content-type-options':'nosniff'});res.end(index);}catch{return false;}}
async function route(req:http.IncomingMessage,res:http.ServerResponse) {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`); const p=url.pathname;
  if (req.method==='GET' && p==='/healthz') return json(res,200,{ok:true,service:'vitrina-atlas',database:pool?'postgresql':'local-file',time:new Date().toISOString()});
  if(req.method==='GET'&&!p.startsWith('/api/')&&p!=='/app'&&p!=='/app.js'&&p!=='/product.js'&&p!=='/styles.css'){const served=await serveWeb(req,res,p);if(served!==false)return;}
  if (req.method==='GET' && p==='/') { res.writeHead(302,{location:'/app'}); return res.end(); }
  if (req.method==='GET' && p==='/app') return serveFile(res,'index.html','text/html; charset=utf-8');
  if (req.method==='GET' && p==='/app.js') return serveFile(res,'app.js','text/javascript; charset=utf-8');
  if (req.method==='GET' && p==='/product.js') return serveFile(res,'product.js','text/javascript; charset=utf-8');
  if (req.method==='GET' && p==='/styles.css') return serveFile(res,'styles.css','text/css; charset=utf-8');
  if (req.method==='GET' && p.startsWith('/p/')) return serveFile(res,'product.html','text/html; charset=utf-8');
  if (req.method==='GET' && p==='/api/locations') return json(res,200,{departments:Object.keys(departments).map(key=>({name:prettyDept(key),key,municipalities:departments[key]}))});
  if(req.method==='GET'&&p.startsWith('/api/public/stores/')){const slug=decodeURIComponent(p.slice('/api/public/stores/'.length));let store:any;if(pool){const {rows}=await pool.query(`SELECT tenant_id AS "tenantId",data FROM atlas_records WHERE kind='store' AND data->>'slug'=$1 LIMIT 1`,[slug]);store=rows[0];}else{const row=local.records.find(r=>r.kind==='store'&&r.data.slug===slug);if(row)store={tenantId:row.tenantId,data:row.data};}if(!store||store.data.published!==true)return fail(res,404,'Esta tienda aún no está publicada.');const pList=await products(store.tenantId);const product=pList.find(x=>x.id===store.data.productId);return json(res,200,{store:{title:store.data.title,template:store.data.template,blocks:store.data.blocks||[],product:product?{name:product.name,description:product.description,price:product.price,imageUrl:product.imageUrl,variants:product.variants,stock:product.stock,slug:product.slug,demo:product.demo}:null}});}
  if (req.method==='GET' && p.startsWith('/api/public/products/')) {
    const slug=decodeURIComponent(p.slice('/api/public/products/'.length)); const product=await productBySlug(slug); if (!product) return fail(res,404,'Este enlace de producto no está disponible.');
    return json(res,200,{product:{name:product.name,description:product.description,price:product.price,imageUrl:product.imageUrl,variants:product.variants,stock:product.stock,slug:product.slug,demo:product.demo,source:product.source}});
  }
  if (req.method==='POST' && p.startsWith('/api/public/orders/')) {
    const slug=decodeURIComponent(p.slice('/api/public/orders/'.length)); const product=await productBySlug(slug); if (!product) return fail(res,404,'Este producto ya no está disponible.');
    const data=await body(req); const result=await createOrder(product,data,String(req.headers['idempotency-key'] || ''),'Tienda'); return json(res,result.duplicate?200:201,{...result,demo:product.demo,status:'Pendiente de confirmación',message:result.duplicate?'Ya recibimos este pedido.':'Recibimos tu solicitud. La tienda debe confirmar disponibilidad y entrega.'});
  }
  if (p.startsWith('/api/')) {
    if (req.method==='POST' && p==='/api/register') {
      const input=await body(req); const user=await register(input); signedIn(res,user.id); return json(res,201,{user});
    }
    if (req.method==='POST' && p==='/api/login') { const input=await body(req); const userId=await login(input.email,input.password); signedIn(res,userId); return json(res,200,{ok:true}); }
    if (req.method==='POST' && p==='/api/logout') { const token=cookie(req); if(token)sessions.delete(token); res.setHeader('Set-Cookie','atlas_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0'); return json(res,200,{ok:true}); }
    const user=await current(req); if (!user) return fail(res,401,'Inicia sesión para continuar.'); if(user.suspended) return fail(res,403,'El acceso de este comercio está suspendido.');
    if(req.method==='GET' && p==='/api/session') return json(res,200,{user});
    if(req.method==='GET'&&p==='/api/atlas/status')return json(res,200,{state:'sin_conexion',connected:false,browser:'Chromium aislado no disponible en este proceso',control:'none',url:null,canControl:false});
    if(req.method==='GET' && p==='/api/capabilities') { const capabilities=[
      {id:'dropi',name:'Dropi · API de tiendas',state:'blocked',label:'API pendiente de configurar',summary:'La conexión será por API con token asociado al comercio/tienda; aún no hay endpoints ni formato de token confirmados.',next:'Cuando compartas la documentación/flujo de Dropi, habilitar token de servidor por tienda y validar lectura antes de sincronizar.',requirements:['Token almacenado únicamente en servidor y aislado por comercio','Contrato vigente de autenticación y endpoints','Prueba de lectura de producto, variantes, costo e inventario','Prueba de pedido con aprobación; nunca despachar durante la prueba']},
      {id:'whatsapp',name:'WhatsApp · Baileys + ventas',state:'blocked',label:'QR por vincular',summary:'Baileys genera un QR real cuando el servicio tiene la clave de cifrado; el agente comercial debe trabajar con datos verificados y respetar el control del operador.',next:'Configura WHATSAPP_SESSION_KEY (64 caracteres hexadecimales) como secreto y vincula desde la bandeja. Definir si el agente redacta o envía respuestas.',requirements:['Clave de cifrado de 32 bytes en WHATSAPP_SESSION_KEY','Escaneo del QR desde Dispositivos vinculados','Aceptar que Baileys no es API oficial y puede desconectar/restringir números','No enviar automáticamente mientras una persona tenga el control; usar solo precios, stock y políticas verificadas']},
      {id:'meta-organic',name:'Meta · Chromium en vivo',state:'blocked',label:'Navegador sin conexión',summary:'Meta se operará principalmente en la sesión aislada de Chromium en vivo; no hay cuenta ni sesión conectada.',next:'Conectar Chromium real por comercio, mostrar la misma sesión y detenerse antes de publicar para aprobación.',requirements:['Perfil/cookies aislados por comercio y control visible','Borrador revisable y aprobación específica antes de publicar','No automatizar CAPTCHA, login ni verificaciones','La API oficial, si se habilita después, debe aparecer separada como ejecutada por API']},
      {id:'marketplace',name:'Facebook Marketplace · Chromium',state:'blocked',label:'Navegador sin conexión',summary:'Los borradores se preparan en Atlas; la interacción con Marketplace será desde Chromium en vivo, no simulada.',next:'Conectar sesión de Chromium y validar el flujo permitido antes de intentar crear una publicación.',requirements:['Navegación real en sesión visible','Aprobación específica antes de publicar','Pausar y ceder el control al operador en login o verificación','No bypass de CAPTCHA ni restricciones de plataforma']},
      {id:'meta-ads',name:'Meta Ads · Chromium',state:'blocked',label:'Pauta desactivada',summary:'No existe cuenta publicitaria ni campaña activa. El flujo previsto será visible en Chromium y nunca activará gasto por defecto.',next:'Definir cuenta, moneda y presupuesto máximo; requerir aprobación antes de cualquier cambio que gaste dinero.',requirements:['Cuenta publicitaria autorizada','Presupuesto y tope de gasto','Aprobación explícita antes de activar o modificar gasto','Verificar visualmente el estado final']},
      {id:'atlas-browser',name:'Atlas · Chromium en vivo',state:'blocked',label:'Monitor no iniciado',summary:'Es el canal operativo principal para Meta y Marketplace; aún no hay un navegador aislado conectado a este comercio.',next:'Desplegar servicio real de navegador, streaming y control manual antes de aceptar órdenes de navegación.',requirements:['Perfil aislado por comercio','Monitor de sesión en vivo y control autenticado','Pausa, cancelación, toma y devolución del control','Releer estado y comprobar evidencia tras cada acción']},
      {id:'billing',name:'Correo y facturación SaaS',state:'blocked',label:'No configurado',summary:'No hay recuperación por correo ni proveedor de cobros.',next:'Elegir proveedores; no se generan cobros hasta configurar pago confirmado.',requirements:['Proveedor de correo y recuperación verificable','Planes y límites aprobados','Proveedor de pago configurado','Activar plan solo tras confirmación de pago']}
    ]; const wa=whatsapp.status(user.tenantId);const waCapability=capabilities.find(c=>c.id==='whatsapp')!;if(wa.state==='open'){waCapability.state='ready';waCapability.label='Conectado · Baileys';waCapability.summary=`Sesión activa para ${wa.phone||'el número vinculado'}. Conexión no oficial.`;}else if(wa.state==='needs_key'){waCapability.label='Falta clave de cifrado';waCapability.next='Configura WHATSAPP_SESSION_KEY (64 caracteres hexadecimales) como secreto del servicio.';waCapability.summary='El conector real usa Baileys, pero no inicia sockets ni guarda sesiones hasta configurar cifrado.';}else if(wa.state==='qr'){waCapability.label='QR listo para escanear';waCapability.summary='Esperando que el dueño vincule el dispositivo desde la sección WhatsApp.';}else if(wa.state==='connecting'||wa.state==='reconnecting'){waCapability.label='Conectando';waCapability.summary='Baileys está negociando la conexión; todavía no está listo para enviar mensajes.';}return json(res,200,{storage:pool?'PostgreSQL':'local-file · desarrollo',capabilities});}
    if(req.method==='GET'&&p==='/api/whatsapp/sales-agent')return json(res,200,{settings:await salesAgentSettings(user.tenantId),mode:'autonomous_when_enabled_and_not_operator_control',provider:'reglas_locales',notice:'Respuestas automáticas limitadas a saludos, catálogo y datos registrados; sin descuentos, fletes ni pedidos.'});
    if(req.method==='PATCH'&&p==='/api/whatsapp/sales-agent'){if(user.role!=='owner')return fail(res,403,'Solo el dueño puede activar el agente comercial.');const input=await body(req);const changes:any={};if(typeof input.enabled==='boolean')changes.enabled=input.enabled;if(typeof input.operatorControl==='boolean')changes.operatorControl=input.operatorControl;if(!Object.keys(changes).length)return fail(res,400,'Indica enabled u operatorControl como valor booleano.');const settings=await updateSalesAgent(user.tenantId,changes);await audit(user.tenantId,user.id,'sales_agent.settings.updated',{enabled:settings.enabled,operatorControl:settings.operatorControl});return json(res,200,{settings});}
    if(req.method==='GET'&&p==='/api/whatsapp/status')return json(res,200,{status:whatsapp.status(user.tenantId,user.role==='owner')});
    if(req.method==='POST'&&p==='/api/whatsapp/connect'){if(user.role!=='owner')return fail(res,403,'Solo el dueño puede vincular el número.');const status=await whatsapp.connect(user.tenantId);await audit(user.tenantId,user.id,'whatsapp.connect.started',{});return json(res,202,{status});}
    if(req.method==='POST'&&p==='/api/whatsapp/disconnect'){if(user.role!=='owner')return fail(res,403,'Solo el dueño puede desconectar el número.');const status=await whatsapp.disconnect(user.tenantId);await audit(user.tenantId,user.id,'whatsapp.disconnected',{});return json(res,200,{status});}
    if(req.method==='POST'&&p==='/api/whatsapp/logout'){if(user.role!=='owner')return fail(res,403,'Solo el dueño puede desvincular el número.');const status=await whatsapp.logout(user.tenantId);await audit(user.tenantId,user.id,'whatsapp.unlinked',{});return json(res,200,{status});}
    if(req.method==='GET'&&p==='/api/whatsapp/conversations')return json(res,200,{conversations:await whatsappConversations(user.tenantId)});
    if(req.method==='GET'&&p==='/api/whatsapp/messages'){const jid=url.searchParams.get('jid')||'';if(jid.length>120||(!jid.endsWith('@s.whatsapp.net')&&!jid.endsWith('@lid')))return fail(res,400,'Conversación no válida.');return json(res,200,{messages:await whatsappMessages(user.tenantId,jid)});}
    if(req.method==='POST'&&p==='/api/whatsapp/messages'){const sales=await salesAgentSettings(user.tenantId);if(sales.enabled&&!sales.operatorControl)return fail(res,409,'Toma el control manual para enviar. El agente automático está activo.');const input=await body(req);const jid=String(input.jid||'');const text=String(input.text||'').trim();if((!jid.endsWith('@s.whatsapp.net')&&!jid.endsWith('@lid'))||jid.length>120||text.length<1||text.length>4000)return fail(res,400,'Revisa conversación y mensaje (máximo 4.000 caracteres).');const known=await whatsappMessages(user.tenantId,jid);if(!known.length)return fail(res,404,'Solo puedes responder conversaciones recibidas por este comercio.');const sent=await whatsapp.send(user.tenantId,jid,text);const sentId=String(sent?.key?.id||crypto.randomUUID());await saveWhatsAppMessage({tenantId:user.tenantId,messageId:sentId,jid,name:known.at(-1)?.name||jid.split('@')[0],direction:'outgoing',text,sentAt:new Date().toISOString()});await audit(user.tenantId,user.id,'whatsapp.message.sent',{messageId:sentId});return json(res,202,{ok:true,messageId:sentId});}
    if(req.method==='GET' && p==='/api/products') return json(res,200,{products:await products(user.tenantId)});
    if(req.method==='POST' && p==='/api/products') return json(res,201,{product:await createProduct(user.tenantId,await body(req))});
    if(req.method==='POST'&&p==='/api/demo/import'){if(process.env.NODE_ENV==='production')return fail(res,403,'El producto de muestra solo se permite en desarrollo/pruebas.');const already=(await products(user.tenantId)).find(x=>x.demo&&x.name==='Combo 5 en 1 + cepillo alisador');if(already)return json(res,200,{product:already,alreadyImported:true});const product=await createProduct(user.tenantId,{name:'Combo 5 en 1 + cepillo alisador',description:'Producto de muestra para probar el recorrido local. Los datos y el inventario son ficticios y no se deben despachar.',price:130000,cost:58000,stock:10,variants:[],demo:true,source:'Muestra de prueba'});return json(res,201,{product});}
    const productMatch=p.match(/^\/api\/products\/([a-f0-9-]{36})$/);
    if(productMatch&&req.method==='GET'){const product=(await products(user.tenantId)).find(x=>x.id===productMatch[1]);return product?json(res,200,{product}):fail(res,404,'Producto no encontrado en este comercio.');}
    if(productMatch&&req.method==='PATCH'){if(user.role!=='owner')return fail(res,403,'Solo el dueño puede editar el producto.');const input=await body(req);const price=Number(input.price),cost=Number(input.cost),stock=Number(input.stock);if(!Number.isSafeInteger(price)||price<1||price>200_000_000||!Number.isSafeInteger(cost)||cost<0||cost>200_000_000||!Number.isSafeInteger(stock)||stock<0||stock>10_000_000)return fail(res,400,'Precio, costo o stock no válido.');let updated:any;if(pool){const result=await pool.query(`UPDATE atlas_products SET price=$1,cost=$2,stock=$3 WHERE id=$4 AND tenant_id=$5 RETURNING id,tenant_id AS "tenantId",slug,name,description,price,cost,stock,image_url AS "imageUrl",variants,status,source,demo,created_at AS "createdAt"`,[price,cost,stock,productMatch[1],user.tenantId]);updated=result.rows[0];}else{updated=local.products.find(x=>x.id===productMatch[1]&&x.tenantId===user.tenantId);if(updated){updated.price=price;updated.cost=cost;updated.stock=stock;updated.createdAt=new Date().toISOString();await saveLocal();}}if(!updated)return fail(res,404,'Producto no encontrado en este comercio.');await audit(user.tenantId,user.id,'product.price.updated',{productId:updated.id});return json(res,200,{product:updated});}
    if(req.method==='GET'&&p==='/api/records'){const kind=url.searchParams.get('kind');if(!['store','post','task'].includes(kind||''))return fail(res,400,'Tipo de registro no válido.');return json(res,200,{records:await records(user.tenantId,kind as AtlasRecord['kind'])});}
    if(req.method==='POST'&&p==='/api/records'){const input=await body(req);if(!['store','post','task'].includes(input.kind))return fail(res,400,'Tipo de registro no válido.');const row=await saveRecord(user.tenantId,input.kind,input.data);await audit(user.tenantId,user.id,`${input.kind}.created`,{recordId:row.id});return json(res,201,{record:row});}
    const recordMatch=p.match(/^\/api\/records\/([a-f0-9-]{36})$/);if(recordMatch&&req.method==='PATCH'){const input=await body(req);const old=(await Promise.all((['store','post','task'] as const).map(kind=>records(user.tenantId,kind)))).flat().find(r=>r.id===recordMatch[1]);if(!old)return fail(res,404,'Registro no encontrado en este comercio.');const updated=await saveRecord(user.tenantId,old.kind,input.data,old.id);await audit(user.tenantId,user.id,`${old.kind}.updated`,{recordId:old.id});return json(res,200,{record:updated});}

    if(req.method==='GET' && p==='/api/orders') { const ps=await products(user.tenantId); const map=new Map(ps.map(x=>[x.id,x.name])); return json(res,200,{orders:(await orders(user.tenantId)).map(o=>({...o,productName:map.get(o.productId)||'Producto'}))}); }
    const deliveredMatch=req.method==='POST' && p.match(/^\/api\/orders\/([a-f0-9-]+)\/delivered$/);
    if(deliveredMatch) {
      if(user.role!=='owner') return fail(res,403,'Solo el dueño puede registrar la entrega.');
      const input=await body(req); const reference=String(input.deliveryReference||'').trim();
      if(reference.length<6||reference.length>120) return fail(res,400,'Escribe la referencia de entrega confirmada (6 a 120 caracteres).');
      const orderId=deliveredMatch[1]; let changed=false;
      if(pool) { const update=await pool.query(`UPDATE atlas_orders SET status='Entregado' WHERE id=$1 AND tenant_id=$2 AND status='Pendiente de confirmación'`,[orderId,user.tenantId]); changed=Boolean(update.rowCount); }
      else { const order=local.orders.find(o=>o.id===orderId&&o.tenantId===user.tenantId&&o.status==='Pendiente de confirmación'); if(order){order.status='Entregado';await saveLocal();changed=true;} }
      if(!changed) return fail(res,404,'No encontramos un pedido pendiente de este comercio.');
      await audit(user.tenantId,user.id,'order.delivered',{orderId,deliveryReference:reference});
      return json(res,200,{ok:true,status:'Entregado'});
    }
    if(req.method==='GET' && p==='/api/summary') {
      const [ps,os]=await Promise.all([products(user.tenantId),orders(user.tenantId)]); const delivered=os.filter(o=>o.status==='Entregado'); const deliveredProductCost=delivered.reduce((sum,o)=>sum+(ps.find(x=>x.id===o.productId)?.cost||0)*o.quantity,0); const profit=delivered.reduce((sum,o)=>sum+o.total,0)-deliveredProductCost;
      return json(res,200,{productCount:ps.length,orderCount:os.length,pendingCount:os.filter(o=>o.status==='Pendiente de confirmación').length,deliveredCount:delivered.length,collectedCount:os.filter(o=>o.status==='Cobrado').length,deliveredProductCost,costPerDeliveredOrder:delivered.length?Math.round(deliveredProductCost/delivered.length):0,deliveredProfit:profit,marginPerDeliveredOrder:delivered.length?Math.round(profit/delivered.length):0,ordersByChannel:['Tienda','WhatsApp','Marketplace orgánico','Meta orgánico','Meta Ads','Desconocido'].map(channel=>{const channelOrders=os.filter(o=>o.channel===channel);const deliveredChannel=channelOrders.filter(o=>o.status==='Entregado');const channelProfit=deliveredChannel.reduce((sum,o)=>sum+o.total-(ps.find(x=>x.id===o.productId)?.cost||0)*o.quantity,0);return {channel,count:channelOrders.length,delivered:deliveredChannel.length,profit:channelProfit};})});
    }
  }
  return fail(res,404,'Ruta no encontrada.');
}
const server=http.createServer(async(req,res)=>{
  try { await route(req,res); }
  catch(e:any) { console.error('Atlas request error:',e?.message || 'Error'); if(!res.headersSent) fail(res,e.status||500,e.status?e.message:'Ocurrió un error. Intenta de nuevo.'); else res.destroy(); }
});
await init();
whatsapp=new WhatsAppHub(path.resolve(process.env.DATA_DIR||path.join(root,'data')),process.env.WHATSAPP_SESSION_KEY,async message=>{await saveWhatsAppMessage(message);await handleSalesAgentMessage(message);});
void whatsapp.resumeExisting();
server.listen(port,host,()=>console.log(`Vitrina Atlas listo en http://${host}:${port} (${pool?'PostgreSQL':'almacenamiento local de desarrollo'})`));
process.on('SIGTERM',()=>{void whatsapp.closeAll();server.close(()=>{void pool?.end();process.exit(0);});});
process.on('SIGINT',()=>{void whatsapp.closeAll();server.close(()=>{void pool?.end();process.exit(0);});});
