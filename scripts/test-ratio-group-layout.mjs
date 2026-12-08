import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
const dir=await mkdtemp(join(tmpdir(),'tg-ratio-layout-'));
await build({entryPoints:['lib/ratio-group-layout.ts'],bundle:true,platform:'node',format:'esm',outfile:join(dir,'layout.mjs')});
const {arrangeRatioGroup}=await import(pathToFileURL(join(dir,'layout.mjs')));
after(()=>rm(dir,{recursive:true,force:true}));
const wide=16/9,tall=9/16;
const groups={A:[wide,1,tall],B:[wide,1],C:[wide,tall],D:[1,tall]};
const permutations=items=>items.length<2?[items]:items.flatMap((item,i)=>permutations(items.filter((_,j)=>i!==j)).map(rest=>[item,...rest]));
const epsilon=1e-7;
function fits(ratios,width,height,viewport){
 const result=arrangeRatioGroup(ratios,width,height,viewport);
 assert.equal(result.tiles.length,ratios.length);
 assert.ok(result.width<=width+epsilon&&result.height<=height+epsilon);
 result.tiles.forEach((tile,i)=>{
  for(const value of Object.values(tile))assert.ok(Number.isFinite(value));
  assert.ok(tile.width>0&&tile.height>0);
  assert.ok(Math.abs(tile.width/tile.height-ratios[i])<epsilon,'source ratio must be preserved');
  assert.ok(tile.left>=-epsilon&&tile.top>=-epsilon);
  assert.ok(tile.left+tile.width<=result.width+epsilon&&tile.top+tile.height<=result.height+epsilon);
  for(const other of result.tiles.slice(i+1)){
   const overlapX=Math.min(tile.left+tile.width,other.left+other.width)-Math.max(tile.left,other.left);
   const overlapY=Math.min(tile.top+tile.height,other.top+other.height)-Math.max(tile.top,other.top);
   assert.ok(overlapX<=epsilon||overlapY<=epsilon,'tiles must not overlap');
  }
 });
 return result;
}
for(const [name,ratios] of Object.entries(groups))test(`group ${name} fits width and height in every order across desktop, phone and short canvases`,()=>{
 for(const order of permutations(ratios))for(const [width,height] of [[1148,452],[626,420],[319,291],[700,1000],[1600,200],[53,95],[10,10],[1,1]])for(const viewport of [390,765,1100,1101,1440])fits(order,width,height,viewport);
});
test('landscape/portrait stack reserves portrait height instead of leaving a tiny leftover tile',()=>{
 for(const [width,height] of [[626,420],[319,291],[1000,700]]){
  const {tiles:[h,v]}=fits([wide,tall],width,height,765);
  assert.ok(v.top>=h.top+h.height,'portrait follows landscape');
  assert.ok(Math.abs(v.height/(h.height+v.height)-.6)<epsilon);
  assert.ok(v.height>h.height,'portrait keeps its intended prominence');
  assert.ok(Math.abs(v.left+v.width/2-(h.left+h.width/2))<epsilon);
 }
});
test('landscape/portrait uses the original stable 1100px width breakpoint, independent of height',()=>{
 for(const height of [150,420,1200]){
  const stacked=fits([wide,tall],626,height,1100).tiles;
  assert.ok(stacked[1].top>=stacked[0].top+stacked[0].height);
  const row=fits([wide,tall],626,height,1101).tiles;
  assert.ok(row[1].left>=row[0].left+row[0].width);
  assert.ok(Math.abs(row[0].width/row[1].width-2)<epsilon);
 }
});
test('other group transitions and proportions remain intact',()=>{
 const aWide=fits(groups.A,1500,500,1440).tiles;
 assert.ok(aWide[0].left<aWide[1].left&&aWide[1].left<aWide[2].left);
 const aStack=fits(groups.A,500,800,1440).tiles;
 assert.ok(aStack[1].top>=aStack[0].height&&aStack[2].top===aStack[1].top);
 const bWide=fits(groups.B,1200,500,1440).tiles;
 assert.ok(Math.abs(bWide[0].height-bWide[1].height)<epsilon);
 const bStack=fits(groups.B,500,800,1440).tiles;
 assert.ok(Math.abs(bStack[0].width-bStack[1].width)<epsilon&&bStack[1].top>=bStack[0].height);
 const dWide=fits(groups.D,1000,700,1440).tiles;
 assert.ok(Math.abs(dWide[0].width-dWide[1].width)<epsilon&&dWide[1].left>dWide[0].left);
 const dStack=fits(groups.D,300,800,1440).tiles;
 assert.ok(Math.abs(dStack[0].width-dStack[1].width)<epsilon&&dStack[1].top>=dStack[0].height);
});
test('zero-sized or unavailable canvases remain empty',()=>{
 for(const [width,height] of [[0,500],[500,0],[-1,100],[100,-1]])assert.deepEqual(arrangeRatioGroup(groups.C,width,height),{width:0,height:0,tiles:[]});
});
