import {test} from 'node:test'
import assert from 'node:assert/strict'
import {controle,Limite} from './controle.mjs'

test('janela móvel separa agentes e propostas e libera no segundo correto',()=>{
  let t=0
  const uso=controle({MCP_POR_MINUTO:2,PROPOSTAS_POR_MINUTO:1},()=>t)
  uso.consumir('agente','a')
  t=12001
  uso.consumir('agente','a')
  uso.consumir('agente','b')
  uso.consumir('proposta','a')
  assert.throws(()=>uso.consumir('proposta','a'),Limite)
  assert.throws(()=>uso.consumir('agente','a'),e=>e.segundos===48)
  t=60000
  uso.consumir('agente','a')
  assert.throws(()=>uso.consumir('agente','a'),Limite)
})
test('agrupa consultas, separa caixas e filtros e expira sem renovar a cada leitura',async()=>{
  let t=0,n=0
  const uso=controle({},()=>t)
  const buscar=(id,f)=>uso.consultar(id,'buscar',[f],async()=>++n)
  assert.deepEqual(await Promise.all(Array.from({length:20},()=>buscar('a',1))),Array(20).fill(1))
  assert.equal(uso.resumo().agrupadas,19)
  assert.equal(await buscar('a',2),2)
  assert.equal(await buscar('b',1),3)
  t=19999
  assert.equal(await buscar('a',1),1)
  t++
  assert.equal(await buscar('a',1),4)
})
test('invalidação durante a consulta impede repopular o cache',async()=>{
  const uso=controle({})
  const p=uso.consultar('a','listar',[],async()=>1)
  uso.invalidar('a')
  await p
  assert.equal(uso.resumo().entradas,0)
})
test('erros, conteúdo, downloads e respostas não ficam no cache',async()=>{
  const uso=controle({})
  await assert.rejects(uso.consultar('a','status',[],()=>{throw Error()}))
  for(const op of ['ler','baixar','resposta'])await uso.consultar('a',op,[],()=>1)
  assert.equal(uso.resumo().entradas,0)
  assert.equal(uso.resumo().ativas,0)
})
test('limita concorrência, chamadas reais e tamanho do cache',async()=>{
  const uso=controle({IMAP_POR_MINUTO:2,IMAP_SIMULTANEAS:1})
  const p=uso.consultar('a','status',[],()=>1)
  await assert.rejects(uso.consultar('b','status',[],()=>2),Limite)
  await p
  await uso.consultar('a','listar',[],()=>1)
  await uso.consultar('a','status',[],()=>2)
  await assert.rejects(uso.consultar('a','ler',[],()=>1),Limite)
  for(let i=0;i<300;i++)await uso.consultar(String(i),'listar',[],()=>'x'.repeat(40000))
  assert(uso.resumo().entradas<=256)
  assert(uso.resumo().bytes<=8388608)
})

