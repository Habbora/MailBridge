import {appendFileSync,existsSync,readFileSync} from 'node:fs'
import {token,secrets} from '../packages/core/crypto'
secrets('dados')
const text=existsSync('.env')?readFileSync('.env','utf8'):''
for(const name of ['POSTGRES_PASSWORD','REDIS_PASSWORD']){
 if(!new RegExp('^\\s*'+name+'\\s*=','m').test(text))appendFileSync('.env','\n'+name+'='+token()+'\n',{mode:0o600})
}
console.log('Configuração verificada. Token administrativo em dados/admin.')
