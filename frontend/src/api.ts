export type User={id:string;email:string;tenantId:string;role:'owner'|'operator';tenantName:string;plan:string;suspended:boolean};
export type Product={id:string;tenantId:string;slug:string;name:string;description:string;price:number;cost:number;stock:number;imageUrl:string;variants:string[];status:string;source:string;demo:boolean;createdAt:string};
export type Order={id:string;tenantId:string;productId:string;customer:string;phone:string;department:string;municipality:string;address:string;quantity:number;variant:string;paymentMethod:string;channel:string;status:string;total:number;demo:boolean;createdAt:string;productName:string};
export type AtlasRecord={id:string;kind:'store'|'post'|'task';data:Record<string,any>;updatedAt:string};
export type Capability={id:string;name:string;state:string;label:string;summary:string;next:string;requirements:string[]};
export const money=(n:number)=>new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',maximumFractionDigits:0}).format(Number(n)||0);
export const esc=(s:unknown)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export async function api<T=any>(url:string,options:RequestInit={}){let response:Response;try{response=await fetch(url,{credentials:'same-origin',...options,headers:{...(options.body?{'content-type':'application/json'}:{}),...(options.headers||{})}})}catch{throw new Error('No se pudo conectar con Vitrina Atlas.')}let data:any={};try{data=await response.json()}catch{}if(!response.ok){const e=new Error(data.error||`La solicitud falló (${response.status}).`) as Error&{status:number};e.status=response.status;throw e}return data as T}
export const post=(url:string,data:unknown)=>api(url,{method:'POST',body:JSON.stringify(data)});
export const patch=(url:string,data:unknown)=>api(url,{method:'PATCH',body:JSON.stringify(data)});
