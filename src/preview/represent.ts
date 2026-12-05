import type {Row} from '../types';

/** Lightweight column type detected from the loaded preview values. */
export type FieldType='integer'|'number'|'boolean'|'date'|'json'|'url'|'text'|'empty';
export type Representation='csv'|'tsv'|'json'|'jsonl'|'xml'|'yaml'|'markdown'|'sql';
export type MediaKind='image'|'audio'|'video'|'document';

export const REPRESENTATIONS:{id:Representation;label:string}[]=[
 {id:'csv',label:'CSV'},{id:'tsv',label:'TSV'},{id:'json',label:'JSON'},{id:'jsonl',label:'JSON Lines'},
 {id:'xml',label:'XML'},{id:'yaml',label:'YAML'},{id:'markdown',label:'Markdown'},{id:'sql',label:'SQL'}
];

const INT=/^[-+]?\d+$/,NUM=/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i,BOOL=/^(true|false|yes|no)$/i;
const DATE=/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
const URL_RE=/^(https?:\/\/\S+|data:[a-z]+\/[a-z0-9.+-]+[;,][\s\S]+)$/i;

/** Parse a cell that holds a JSON object or array. Returns undefined for plain values. */
export function parseJsonCell(value:string):unknown{
 const t=value.trim();
 if(!(t.startsWith('{')&&t.endsWith('}'))&&!(t.startsWith('[')&&t.endsWith(']')))return undefined;
 try{const v:unknown=JSON.parse(t);return v!==null&&typeof v==='object'?v:undefined;}catch{return undefined;}
}

export function inferType(values:string[]):FieldType{
 const present=values.filter(v=>v.trim()!=='');
 if(!present.length)return 'empty';
 const all=(fn:(v:string)=>boolean)=>present.every(v=>fn(v.trim()));
 if(all(v=>INT.test(v)))return 'integer';
 if(all(v=>NUM.test(v)))return 'number';
 if(all(v=>BOOL.test(v)))return 'boolean';
 if(all(v=>DATE.test(v)))return 'date';
 if(all(v=>parseJsonCell(v)!==undefined))return 'json';
 if(all(v=>URL_RE.test(v)))return 'url';
 return 'text';
}

export function inferTypes(columns:string[],rows:Row[],sample=500):Record<string,FieldType>{
 const slice=rows.slice(0,sample);
 return Object.fromEntries(columns.map(c=>[c,inferType(slice.map(r=>r[c]??''))]));
}

/** Type-aware comparison used for column sorting. Empty values always sort last. */
export function compareValues(a:string,b:string,type:FieldType):number{
 const ea=a.trim()==='',eb=b.trim()==='';
 if(ea||eb)return ea===eb?0:ea?1:-1;
 if(type==='integer'||type==='number')return Number(a)-Number(b);
 if(type==='date')return Date.parse(a)-Date.parse(b);
 return a.localeCompare(b,undefined,{numeric:true,sensitivity:'base'});
}

export function mediaKindOf(value:string):MediaKind|null{
 const v=value.trim();
 if(!URL_RE.test(v))return null;
 const lower=v.toLowerCase();
 if(lower.startsWith('data:image/'))return 'image';
 if(lower.startsWith('data:audio/'))return 'audio';
 if(lower.startsWith('data:video/'))return 'video';
 if(lower.startsWith('data:application/pdf'))return 'document';
 const path=lower.split(/[?#]/)[0];
 if(/\.(png|jpe?g|gif|webp|avif|svg|bmp)$/.test(path))return 'image';
 if(/\.(mp3|wav|ogg|oga|m4a|flac|aac|opus)$/.test(path))return 'audio';
 if(/\.(mp4|webm|ogv|mov|m4v)$/.test(path))return 'video';
 if(/\.(pdf|docx?|pptx?|txt|md|rtf)$/.test(path))return 'document';
 return null;
}

/** File-type label of a media reference, e.g. PNG or SVG. */
export function mediaFormatOf(value:string):string{
 const v=value.trim().toLowerCase();
 const data=/^data:[a-z]+\/([a-z0-9.+-]+)/.exec(v);
 if(data)return data[1].replace('svg+xml','svg').toUpperCase();
 const ext=/\.([a-z0-9]+)$/.exec(v.split(/[?#]/)[0]);
 return ext?ext[1].toUpperCase():'—';
}

export interface MediaRef{row:number;column:string;url:string;kind:MediaKind}
export function collectMedia(columns:string[],rows:Row[],indexes:number[]):MediaRef[]{
 const out:MediaRef[]=[];
 for(const i of indexes){
  const row=rows[i];
  for(const column of columns){
   const kind=mediaKindOf(row[column]??'');
   if(kind)out.push({row:i,column,url:row[column].trim(),kind});
  }
 }
 return out;
}

const cellValue=(v:string):unknown=>{const parsed=parseJsonCell(v);return parsed===undefined?v:parsed;};
export const recordOf=(columns:string[],row:Row)=>Object.fromEntries(columns.map(c=>[c,cellValue(row[c]??'')]));

const csvEsc=(s:string)=>/[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
const tsvEsc=(s:string)=>s.replace(/\\/g,'\\\\').replace(/\t/g,'\\t').replace(/\r?\n/g,'\\n');
const xmlEsc=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
const mdEsc=(s:string)=>s.replace(/\\/g,'\\\\').replace(/\|/g,'\\|').replace(/\r?\n/g,'<br>');
const sqlIdent=(s:string)=>'"'+s.replace(/"/g,'""')+'"';
const sqlType:Record<FieldType,string>={integer:'BIGINT',number:'DOUBLE PRECISION',boolean:'BOOLEAN',date:'DATE',json:'JSON',url:'TEXT',text:'TEXT',empty:'TEXT'};

function sqlValue(v:string,type:FieldType):string{
 const t=v.trim();
 if(t==='')return 'NULL';
 if(type==='integer'||type==='number')return t;
 if(type==='boolean')return /^(true|yes)$/i.test(t)?'TRUE':'FALSE';
 return "'"+v.replace(/'/g,"''")+"'";
}

export function tableNameOf(fileName:string):string{
 const base=fileName.replace(/\.[^.]+$/,'').toLowerCase().replace(/[^a-z0-9_]+/g,'_').replace(/^_+|_+$/g,'');
 return /^[a-z_]/.test(base)?base:'t_'+(base||'dataset');
}

/** Render rows in an alternative text representation. Values keep their original text. */
export function represent(kind:Representation,columns:string[],rows:Row[],types:Record<string,FieldType>,tableName='dataset'):string{
 switch(kind){
  case 'csv':return [columns.map(csvEsc).join(','),...rows.map(r=>columns.map(c=>csvEsc(r[c]??'')).join(','))].join('\n');
  case 'tsv':return [columns.map(tsvEsc).join('\t'),...rows.map(r=>columns.map(c=>tsvEsc(r[c]??'')).join('\t'))].join('\n');
  case 'json':return JSON.stringify(rows.map(r=>recordOf(columns,r)),null,2);
  case 'jsonl':return rows.map(r=>JSON.stringify(recordOf(columns,r))).join('\n');
  case 'xml':return ['<?xml version="1.0" encoding="UTF-8"?>','<dataset>',
   ...rows.map(r=>['  <record>',...columns.map(c=>'    <field name="'+xmlEsc(c)+'">'+xmlEsc(r[c]??'')+'</field>'),'  </record>'].join('\n')),'</dataset>'].join('\n');
  case 'yaml':return rows.length?rows.map(r=>columns.map((c,i)=>(i===0?'- ':'  ')+JSON.stringify(c)+': '+JSON.stringify(r[c]??'')).join('\n')).join('\n'):'[]';
  case 'markdown':return ['| '+columns.map(mdEsc).join(' | ')+' |','| '+columns.map(()=>'---').join(' | ')+' |',
   ...rows.map(r=>'| '+columns.map(c=>mdEsc(r[c]??'')).join(' | ')+' |')].join('\n');
  case 'sql':{
   const t=sqlIdent(tableName);
   const create='CREATE TABLE '+t+' (\n'+columns.map(c=>'  '+sqlIdent(c)+' '+sqlType[types[c]||'text']).join(',\n')+'\n);';
   if(!rows.length)return create;
   const cols=columns.map(sqlIdent).join(', ');
   return create+'\n\nINSERT INTO '+t+' ('+cols+') VALUES\n'+rows.map(r=>'  ('+columns.map(c=>sqlValue(r[c]??'',types[c]||'text')).join(', ')+')').join(',\n')+';';
  }
 }
}
