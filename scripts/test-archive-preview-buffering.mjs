import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const project=fileURLToPath(new URL('../',import.meta.url));
const {outputFiles}=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {VideoArchive} from './components/VideoArchive';createRoot(document.getElementById('root')).render(<VideoArchive onClose={()=>{}} onImported={()=>{}}/>);`,resolveDir:project,loader:'tsx'},loader:{'.css':'empty','.module.css':'empty'},bundle:true,write:false,platform:'browser',jsx:'automatic',tsconfig:project+'/tsconfig.json',logLevel:'silent'});
const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),headless:true});
try {
 const page=await browser.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
 const rows=['123456','234567'].map((id,index)=>({id,title:`Fixture ${index+1}`,client:'',folder:'',duration:100,uploadDate:'2024-05-24',status:'available',file:{id:`file${id}`},candidates:[],job:null,muxAssetId:null}));
 const catalog={revision:'1',activeJobs:0,matchingIds:[],clientCounts:{},directoryClients:[],lastEdit:null,rows,total:2,catalogTotal:2,available:2,nextOffset:null,clients:[],years:[],state:null};
 await page.route('http://archive.test/**',route=>{const url=new URL(route.request().url());if(url.searchParams.has('preview'))return;return route.fulfill(url.pathname==='/api/admin/archive'?{json:catalog}:{contentType:'text/html',body:'<div id="root"></div>'});});
 await page.goto('http://archive.test');await page.addScriptTag({content:outputFiles[0].text});
 await page.getByRole('button',{name:/Fixture 1/}).click();
 assert.equal(await page.getByRole('progressbar',{name:'Seconds buffered ahead'}).count(),0);assert.equal(await page.locator('video').getAttribute('preload'),'auto');
 await page.locator('video').evaluate(v=>{Object.defineProperty(v,'duration',{configurable:true,value:NaN});v.dispatchEvent(new Event('play'));});
 const bar=page.getByRole('progressbar',{name:'Seconds buffered ahead'});await bar.waitFor();assert.equal(await bar.getAttribute('value'),null);
 await page.locator('video').evaluate(v=>{Object.defineProperty(v,'duration',{configurable:true,value:100});Object.defineProperty(v,'currentTime',{configurable:true,value:10,writable:true});Object.defineProperty(v,'buffered',{configurable:true,value:{length:3,start:i=>[0,9,80][i],end:i=>[2,12,90][i]}});v.dispatchEvent(new Event('progress'));});
 await page.waitForFunction(()=>document.querySelector('progress')?.value===2);assert.equal(await bar.getAttribute('max'),'5');
 await page.locator('video').dispatchEvent('waiting');await page.getByRole('status').filter({hasText:'Loading preview…'}).waitFor();
 // canplay is readiness, not proof that playback has actually resumed.
 await page.locator('video').dispatchEvent('canplay');await page.getByRole('status').filter({hasText:'Loading preview…'}).waitFor();
 await page.locator('video').dispatchEvent('playing');await page.getByRole('status').filter({hasText:'Buffered ahead'}).waitFor();
 // Evicting already played data must not change the ahead measurement.
 await page.locator('video').evaluate(v=>{Object.defineProperty(v,'buffered',{configurable:true,value:{length:2,start:i=>[9,80][i],end:i=>[12,90][i]}});v.dispatchEvent(new Event('progress'));});
 assert.equal(await bar.getAttribute('value'),'2');
 await page.locator('video').evaluate(v=>{v.currentTime=11;v.dispatchEvent(new Event('timeupdate'));});await page.waitForFunction(()=>document.querySelector('progress')?.value===1);
 // A cached range after a gap cannot prevent a stall at the current playhead.
 await page.locator('video').evaluate(v=>{v.currentTime=20;v.dispatchEvent(new Event('waiting'));});await page.waitForFunction(()=>document.querySelector('progress')?.value===0);
 await page.locator('video').evaluate(v=>{v.currentTime=99;Object.defineProperty(v,'buffered',{configurable:true,value:{length:1,start:()=>99,end:()=>100}});v.dispatchEvent(new Event('progress'));});await page.waitForFunction(()=>document.querySelector('progress')?.value===1);assert.equal(await bar.getAttribute('max'),'1');
 await page.locator('video').dispatchEvent('pause');await page.getByRole('status').filter({hasText:'Buffered ahead'}).waitFor();
 await page.getByRole('button',{name:/Fixture 2/}).click();assert.equal(await bar.count(),0);
 await page.locator('video').dispatchEvent('play');await bar.waitFor();await page.locator('video').dispatchEvent('error');await page.getByText('This file could not play here.',{exact:false}).waitFor();assert.equal(await bar.count(),0);
 await page.getByRole('button',{name:/Fixture 1/}).click();assert.equal(await page.getByText('This file could not play here.',{exact:false}).count(),0);assert.equal(await bar.count(),0);
 assert.deepEqual(errors,[]);console.log('PASS: upcoming buffer, Safari range eviction, time updates, gaps, canplay versus playing, end-of-video target, switching and errors.');
}finally{await browser.close();}
