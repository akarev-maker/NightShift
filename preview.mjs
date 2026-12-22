// Invoked inside the task's workspace, without any agent credentials.
import {existsSync} from 'node:fs'
import {chromium,webkit} from 'playwright'
const game=existsSync('server/index.ts') && existsSync('src/content/fields/map.ts')
const server=game? await (await import('./server/index.ts')).startServer({port:0,distDir:'dist',savesDir:'/tmp/astra-saves'}):null
try{
 for(const [name,engine] of Object.entries({chromium,webkit})){
 const b=await engine.launch()
 try{
 const page=await b.newPage({viewport:{width:1440,height:900}})
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 if(server){
 await page.goto(server.url)
 await page.getByRole('button',{name:'Play',exact:true}).click()
 await page.getByTestId('plot-name').waitFor({timeout:45000})
 await page.getByRole('region',{name:'Terminal'}).waitFor()
 await page.locator('canvas').first().waitFor()
 await page.evaluate(()=>document.fonts.ready)
 if(errors.length)throw Error(errors.join('\n'))
 await page.screenshot({path:'.git/astra-'+name+'.png'})
 console.log('Captured '+name+' · '+await page.getByTestId('plot-name').innerText())
 }else{
 await page.setContent('<h1>Astra</h1>')
 console.log(name,await page.innerText('h1'))
 }
 }finally{await b.close()}
 }
}finally{await server?.close()}
