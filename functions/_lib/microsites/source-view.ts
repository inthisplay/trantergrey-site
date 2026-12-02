import {z} from 'zod';
import {MicrositeError} from './commands';
import type {DraftFile} from './drafts';
export const sourceReadShape={sourcePath:z.string().min(1).max(160).optional(),sourceOffset:z.number().int().min(0).max(1400000).default(0),sourceLimit:z.number().int().min(1).max(12000).default(6000)};
export type SourceRead={sourcePath?:string;sourceOffset?:number;sourceLimit?:number};
// Model-facing projection only. Files remain complete in storage and the HTTP API.
export function sourceView<T extends {files:DraftFile[]}>(document:T,options:SourceRead={}){
 const {files,...metadata}=document;
 const fileManifest=files.map(file=>({path:file.path,encoding:file.encoding,bytes:file.encoding==='base64'?file.content.length*3/4-(file.content.endsWith('==')?2:file.content.endsWith('=')?1:0):new TextEncoder().encode(file.content).length,...(file.encoding==='utf8'?{characters:file.content.length}:{})}));
 let source:{path:string;content:string;offset:number;nextOffset:number|null;totalCharacters:number}|undefined;
 if(options.sourcePath){const file=files.find(file=>file.path===options.sourcePath);if(!file)throw new MicrositeError('Source file not found.',404);if(file.encoding!=='utf8')throw new MicrositeError('Binary assets stay on the server. Read or edit an HTML, CSS or JavaScript file instead.');const offset=options.sourceOffset??0,limit=options.sourceLimit??6000;if(offset>file.content.length)throw new MicrositeError('Source offset is beyond the file.');const end=Math.min(file.content.length,offset+limit);source={path:file.path,content:file.content.slice(offset,end),offset,nextOffset:end<file.content.length?end:null,totalCharacters:file.content.length};}
 return {...metadata,fileManifest,...(source?{source}:{}),sourceNotice:'Preview metadata contains no embedded assets. Read text with sourcePath/sourceOffset, following source.nextOffset. For draft edits use save_page_draft.edits to replace only named text files while preserving all other files and binary assets. Never reconstruct binary content.'};
}
