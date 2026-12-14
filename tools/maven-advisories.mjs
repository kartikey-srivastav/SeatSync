import {readFileSync,writeFileSync} from 'node:fs'

// Input: mvnw dependency:list -DincludeScope=runtime -DoutputFile=target/phase7-runtime-dependencies.txt
const file=new URL('../backend/target/phase7-runtime-dependencies.txt',import.meta.url)
const entries=readFileSync(file,'utf8').split(/\r?\n/).map(line=>line.trim()).filter(line=>/:jar:/.test(line))
const queries=entries.map(line=>{
  const parts=line.split(/\s+/)[0].split(':')
  const scope=parts.pop(),version=parts.pop()
  if (!['compile','runtime'].includes(scope) || !version) throw Error('Unexpected dependency list format')
  return {package:{ecosystem:'Maven',name:parts.slice(0,2).join(':')},version}
})
if (!queries.length) throw Error('Runtime dependency inventory is empty')
const response=await fetch('https://api.osv.dev/v1/querybatch',{method:'POST',headers:{'Content-Type':'application/json'},
  signal:AbortSignal.timeout(60000),body:JSON.stringify({queries})})
if (!response.ok) throw Error('OSV status '+response.status)
const {results}=await response.json()
if (results.length!==queries.length) throw Error('Incomplete OSV response')
const findings=results.flatMap((r,i)=>(r.vulns || []).map(v=>({...queries[i],id:v.id})))
const report={checkedAt:new Date().toISOString(),packages:queries.length,findings}
writeFileSync(new URL('phase7-osv-final.json',file),JSON.stringify(report,null,2))
console.log('Runtime packages:',queries.length,'advisory matches:',findings.length)
if (findings.length) {
  console.table(findings.map(f=>({package:f.package.name,version:f.version,id:f.id})))
  process.exitCode=1
}
