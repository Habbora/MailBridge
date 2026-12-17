const el = id=>document.getElementById(id)
const modal = document.querySelector('dialog')
let token=''
async function api(path,data={}){
  const r=await fetch('/'+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data)})
  const result=await r.json()
  if(!r.ok) throw Error(result.erro||'Token inválido.')
  return result
}
async function executar(btn,fn){
  btn.disabled=true
  el('msg').textContent='Aguarde…'
  try {el('msg').textContent=await fn()||''}
  catch(e){el('msg').textContent=e.message}
  finally{btn.disabled=false;window.scrollTo(0,0)}
}
function add(parent,tag,text){
  const item=document.createElement(tag)
  item.textContent=text
  parent.append(item)
  return item
}
const total=r=>'Conexão confirmada. '+r.total+' mensagens na INBOX.'
async function atualizar(){
  const {contas,agentes,historico,fila,oauth,uso}=await api('estado')
  el('operacoes').hidden=false
  const l=uso.limites
  el('uso').replaceChildren()
  add(el('uso'),'small',`Por minuto · ${l.agente} ferramentas e ${l.proposta} propostas por agente · ${l.conta} conexões IMAP por conta`)
  add(el('uso'),'div',`${uso.ativas}/${l.simultaneas} conexões em uso · ${uso.entradas} itens em cache por até ${l.ttl} s`)
  add(el('uso'),'div',`Desde a inicialização · ${uso.consultas} consultas IMAP · ${uso.acertos} respostas do cache · ${uso.agrupadas} consultas agrupadas · ${uso.bloqueios} bloqueios`)
  el('config').textContent='Configurados: '+(oauth.join(', ')||'nenhum')+'. Consulte o README para ativar.'
  el('historico').textContent=historico.length?'':'Sem operações registradas.'
  for(const h of historico) add(el('historico'),'div',[new Date(h.quando).toLocaleString(),h.agente,h.acao,h.conta,h.ok?'OK':'Falha'].filter(Boolean).join(' · ')).className='row'
  el('fila').textContent=fila.length?'':'Nenhum envio pendente.'
  for(const d of fila){
    const box=add(el('fila'),'section','')
    box.style.overflowWrap='anywhere'
    const origem=contas.find(c=>c.id===d.conta)
    add(box,'small',agentes.find(a=>a.id===d.agente).nome+' · '+origem.email+' via '+origem.smtp)
    add(box,'h3','Para '+d.para)
    add(box,'b',d.assunto)
    add(box,'p',d.texto).style.whiteSpace='pre-wrap'
    for(const aprovar of [true,false]){
      const btn=add(box,'button',aprovar?'Aprovar e enviar':'Descartar')
      btn.onclick=()=>executar(btn,async()=>{
        if(aprovar&&!confirm('Enviar agora para '+d.para+'?'))return
        try {await api('decidir',{id:d.id,aprovar})} finally {await atualizar()}
        return aprovar?'Mensagem aceita pelo SMTP.':'Proposta descartada.'
      })
    }
  }
  el('login').hidden=true
  el('app').hidden=el('sair').hidden=false
  el('escolha').replaceChildren()
  for(const c of contas){
    const label=add(el('escolha'),'label','')
    const input=add(label,'input','')
    input.type='checkbox';input.name='contas';input.value=c.id
    label.append(' '+c.email)
  }
  for(const [key,items] of Object.entries({contas,agentes})){
    el(key).textContent=items.length?'':'Nenhum registro ainda.'
    for(const item of items){
      const row=add(el(key),'div','')
      row.className='row'
      add(row,'b',item.email||item.nome)
      add(row,'small',item.host||((item.ler?'Texto e envelopes':'Envelopes')+' · '+contas.filter(c=>item.contas.includes(c.id)).map(c=>c.email).join(', ')))
      const data={id:item.id}
      if(item.host){
        const m=item.monitor
        add(row,'small',(item.smtp?'SMTP · '+item.smtp:'Sem SMTP')+' | '+(!m?'Aguardando monitor':(m.ok?m.total+' mensagens'+(m.novos?' · novos IDs':''):'Falha')+' · '+new Date(m.quando).toLocaleString()))
        const btn=add(row,'button','Testar')
        btn.onclick=()=>executar(btn,async()=>total(await api('teste',data)))
      }
      if(!item.host)add(row,'small',[item.anexos?'Anexos':'',item.enviar?'Propostas de envio':''].filter(Boolean).join(' · '))
      const del=add(row,'button',item.host?'Desconectar':'Revogar')
      del.onclick=()=>{
        if(confirm(item.host?'Desconectar conta e revogar agentes que ficarem sem contas?':'Revogar este token?'))
          executar(del,async()=>{await api('remover',data);await atualizar()})
      }
    }
  }
}
for(const form of document.forms) form.onsubmit=e=>{
  e.preventDefault()
  const data=new FormData(form)
  executar(e.submitter||form.querySelector('button'),async()=>{
    let info=''
    if(form.id==='oauth'){
      const tab=window.open('about:blank','_blank')
      if(!tab)throw Error('Permita a abertura de uma nova aba.')
      tab.opener=null
      try{tab.location=(await api('oauth',Object.fromEntries(data))).url}
      catch{tab.close();throw Error('Verifique as credenciais OAuth do provedor no servidor.')}
      info='Após autorizar, clique em Atualizar.'
    }
    if(form.id==='login') token=data.get('token').trim()
    if(form.id==='conta') info=total(await api('conta',Object.fromEntries(data)))
    if(form.id==='agente'){
      const contas=data.getAll('contas')
      if(!contas.length) throw Error('Selecione ao menos uma conta.')
      const r=await api('agente',{nome:data.get('nome'),ler:data.has('ler'),anexos:data.has('anexos'),enviar:data.has('enviar'),contas})
      el('chave').value=r.chave
      el('url').textContent=location.origin+'/mcp'
      modal.showModal()
      el('chave').select()
    }
    form.reset()
    await atualizar()
    return info
  })
}
el('provedor').onchange=e=>el('conta').elements.host.value=e.target.value
el('fechar').onclick=()=>modal.close()
modal.onclose=()=>el('chave').value=''
el('sair').onclick=()=>location.reload()
el('atualizar').onclick=e=>executar(e.target,atualizar)
