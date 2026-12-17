import {createHash} from 'node:crypto'

export class Limite extends Error {
  constructor(segundos){
    super('Limite de uso atingido. Tente novamente em '+segundos+' s.')
    this.segundos=segundos
  }
}

export function controle(env=process.env,agora=()=>performance.now()){
  function numero(nome,padrao,max){
    const n=Number(env[nome]??padrao)
    if(!Number.isSafeInteger(n)||n<1||n>max)throw Error('Valor inválido para '+nome)
    return n
  }
  const limites={
    agente:numero('MCP_POR_MINUTO',60,10000),
    conta:numero('IMAP_POR_MINUTO',30,10000),
    proposta:numero('PROPOSTAS_POR_MINUTO',5,100),
    simultaneas:numero('IMAP_SIMULTANEAS',8,64),
    ttl:numero('CACHE_SEGUNDOS',20,300)
  }
  const janelas=new Map(), cache=new Map(), pendentes=new Map(), ativos=new Map()
  let bytes=0, total=0, proximaLimpeza=0
  const stats={acertos:0,agrupadas:0,bloqueios:0,consultas:0}
  function limpar(t){
    if(t<proximaLimpeza)return
    proximaLimpeza=t+1000
    for(const [k,v] of janelas)if(v.at(-1)<=t-60000)janelas.delete(k)
    for(const [k,v] of cache)if(v.ate<=t)remover(k)
  }
  function bloquear(s){
    stats.bloqueios++
    throw new Limite(s)
  }
  function consumir(tipo,id,max=limites[tipo]){
    const t=agora()
    limpar(t)
    const chave=tipo+':'+id
    const fila=janelas.get(chave)??[]
    while(fila.length&&fila[0]<=t-60000)fila.shift()
    if(fila.length>=max)bloquear(Math.ceil((fila[0]+60000-t)/1000))
    fila.push(t)
    janelas.set(chave,fila)
  }
  function remover(k){
    bytes-=cache.get(k).size
    cache.delete(k)
  }
  function invalidar(id){
    for(const [k,v] of cache)if(v.id===id)remover(k)
    for(const [k,v] of pendentes)if(v.id===id)pendentes.delete(k)
  }
  async function consultar(id,op,args,executar,usarCache=true){
    const t=agora()
    limpar(t)
    const reutilizar=usarCache&&id&&['status','listar','buscar','anexos'].includes(op)
    const k=reutilizar&&createHash('sha256').update(JSON.stringify([id,op,args])).digest('hex')
    const entrada=cache.get(k)
    if(entrada?.ate>t){
      stats.acertos++
      cache.delete(k)
      cache.set(k,entrada)
      return entrada.dados
    }
    if(entrada)remover(k)
    if(pendentes.has(k)){
      stats.agrupadas++
      return pendentes.get(k).promise
    }
    const n=ativos.get(id)??0
    if(total>=limites.simultaneas||n>=2)bloquear(1)
    if(id)consumir('conta',id)
    ativos.set(id,n+1)
    total++
    stats.consultas++
    const tarefa={id,promise:Promise.resolve().then(executar)}
    if(k)pendentes.set(k,tarefa)
    try{
      const dados=await tarefa.promise
      if(k&&pendentes.get(k)===tarefa){
        const size=Buffer.byteLength(JSON.stringify(dados))
        if(size<=262144){
          while(cache.size>=256||bytes+size>8388608)remover(cache.keys().next().value)
          cache.set(k,{id,dados,size,ate:agora()+limites.ttl*1000})
          bytes+=size
        }
      }
      return dados
    }finally{
      if(pendentes.get(k)===tarefa)pendentes.delete(k)
      total--
      const restantes=ativos.get(id)-1
      if(restantes)ativos.set(id,restantes)
      else ativos.delete(id)
    }
  }
  function resumo(){
    limpar(agora())
    return {...stats,limites,entradas:cache.size,bytes,ativas:total}
  }
  return {consumir,consultar,invalidar,resumo}
}
