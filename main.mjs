import {ImapFlow} from 'imapflow';
import {readFile} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import {lerCaixa} from './leitor.mjs';
const action=process.argv[2] ?? 'monitorar';
const user=process.env.IMAP_USER;
const safeLog=(event,details={})=>console.log(JSON.stringify({event,at:new Date().toISOString(),...details}));
async function run(command,args) {
  if (!user?.includes('@')) throw Error('conta IMAP não configurada');
  const pass=(await readFile('/run/secrets/imap-password','utf8')).replace(/\r?\n$/, '');
  if (!pass) throw Error('credencial IMAP não configurada');
  const c=new ImapFlow({
    host:'imap.umbler.com',port:993,secure:true,tls:{rejectUnauthorized:true,minVersion:'TLSv1.2'},
    auth:{user,pass},logger:false,logRaw:false,disableAutoIdle:true,
    connectionTimeout:15000,greetingTimeout:15000,socketTimeout:30000
  });
  c.on('error',()=>{});
  try {return await lerCaixa(c,command,args);} finally {c.close();}
}
if (action==='monitorar') {
  let baseline;
  let delay=300000;
  for (;;) {
    try {
      const now=await run('status',[]);
      if (!baseline || baseline.uidValidity!==now.uidValidity) safeLog('imap_ok', {total:now.total});
      else if (now.uidNext>baseline.uidNext) safeLog('novos_identificadores',{quantidade:now.uidNext-baseline.uidNext});
      baseline=now;
      delay=300000;
    } catch {
      safeLog('falha_imap',{nova_tentativa_em_minutos:delay/60000});
    }
    await sleep(delay);
    delay=Math.min(delay*2,1800000);
  }
} else {
  try {console.log(JSON.stringify(await run(action,process.argv.slice(3)),null,2));}
  catch {console.error('Não foi possível concluir. Confira configuração, conexão e, para ler, o UIDVALIDITY e UID mostrados em listar.');process.exitCode=1;}
}
