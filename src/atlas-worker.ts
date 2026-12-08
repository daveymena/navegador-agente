import 'dotenv/config';
import pg from 'pg';
const { Pool } = pg;
if (!process.env.DATABASE_URL) {
  console.error('Atlas Worker requiere DATABASE_URL; no ejecutará tareas en modo local.');
  process.exit(1);
}
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === '1' ? { rejectUnauthorized: false } : undefined });
let stopping = false;
let busy = false;
async function loop() {
  if (stopping || busy) return;
  busy = true;
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const job = await client.query(`SELECT id,tenant_id,type FROM atlas_jobs WHERE status='queued' AND run_at<=now() ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`);
      if (job.rows[0]) {
        const item = job.rows[0];
        await client.query(`UPDATE atlas_jobs SET status='blocked', finished_at=now(), message='Integración externa no configurada; no se ejecutó ninguna acción.' WHERE id=$1`, [item.id]);
        await client.query(`INSERT INTO atlas_audit(id,tenant_id,actor_id,action,details) VALUES($1,$2,NULL,'job.blocked',$3)`, [crypto.randomUUID(), item.tenant_id, JSON.stringify({ jobId:item.id, type:item.type })]);
        console.log(`Job ${item.id} de comercio ${item.tenant_id} bloqueado con seguridad: integración no configurada.`);
      }
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  } catch (error:any) { console.error('Atlas Worker:',error?.message || 'error de base de datos'); }
  finally { busy=false; if (!stopping) setTimeout(loop,1500); }
}
await pool.query(`CREATE TABLE IF NOT EXISTS atlas_jobs (id text PRIMARY KEY,tenant_id text NOT NULL REFERENCES atlas_tenants(id),type text NOT NULL,payload jsonb NOT NULL DEFAULT '{}',status text NOT NULL DEFAULT 'queued',message text,run_at timestamptz NOT NULL DEFAULT now(),created_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz); CREATE INDEX IF NOT EXISTS atlas_jobs_queue_idx ON atlas_jobs(status,run_at); CREATE TABLE IF NOT EXISTS atlas_audit (id text PRIMARY KEY,tenant_id text NOT NULL REFERENCES atlas_tenants(id),actor_id text,action text NOT NULL,details jsonb NOT NULL DEFAULT '{}',created_at timestamptz NOT NULL DEFAULT now());`);
console.log('Atlas Worker conectado; tareas externas permanecen bloqueadas hasta configurar sus integraciones.');
void loop();
function stop(){stopping=true;void pool.end().finally(()=>process.exit(0));}
process.on('SIGTERM',stop);process.on('SIGINT',stop);
