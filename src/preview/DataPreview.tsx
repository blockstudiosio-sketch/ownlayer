import {createPortal} from 'react-dom';
import {useCallback,useEffect,useMemo,useRef,useState,type KeyboardEvent as ReactKeyboardEvent,type PointerEvent as ReactPointerEvent,type ReactNode} from 'react';
import {
 ArrowDown,ArrowUp,ArrowUpDown,Braces,CalendarDays,Check,ChevronDown,ChevronLeft,ChevronRight,ChevronsLeft,ChevronsRight,
 CircleDashed,Code2,Columns3,Copy,Download,ExternalLink,FileText,Filter,Hash,Image as ImageIcon,LayoutGrid,Link2,List,
 Loader2,Maximize2,Minimize2,Music,Network,PanelRightOpen,Plus,Rows3,Search,Table2,ToggleLeft,Type,Video,X,ZoomIn,ZoomOut
} from 'lucide-react';
import type {DatasetRecord,Preview,Row} from '../types';
import {
 REPRESENTATIONS,collectMedia,compareValues,inferTypes,mediaFormatOf,mediaKindOf,parseJsonCell,recordOf,represent,tableNameOf,
 type FieldType,type MediaKind,type MediaRef,type Representation
} from './represent';

type View='table'|'record'|'tree'|'media'|'raw';
type Op='contains'|'equals'|'not-equals'|'starts'|'gt'|'lt'|'empty'|'not-empty';
interface FilterRule{id:number;column:string;op:Op;value:string}
const OPS:{id:Op;label:string;needsValue:boolean}[]=[
 {id:'contains',label:'contains',needsValue:true},{id:'equals',label:'equals',needsValue:true},
 {id:'not-equals',label:'does not equal',needsValue:true},{id:'starts',label:'starts with',needsValue:true},
 {id:'gt',label:'greater than',needsValue:true},{id:'lt',label:'less than',needsValue:true},
 {id:'empty',label:'is empty',needsValue:false},{id:'not-empty',label:'is not empty',needsValue:false}
];
const TYPE_META:Record<FieldType,{icon:typeof Hash;label:string;width:number}>={
 integer:{icon:Hash,label:'Integer',width:120},number:{icon:Hash,label:'Decimal',width:130},
 boolean:{icon:ToggleLeft,label:'Boolean',width:110},date:{icon:CalendarDays,label:'Date',width:140},
 json:{icon:Braces,label:'Nested JSON',width:250},url:{icon:Link2,label:'URL / reference',width:240},
 text:{icon:Type,label:'Text',width:190},empty:{icon:CircleDashed,label:'Empty',width:120}
};
const MEDIA_META:Record<MediaKind,{icon:typeof Hash;label:string}>={
 image:{icon:ImageIcon,label:'Images'},audio:{icon:Music,label:'Audio'},video:{icon:Video,label:'Video'},document:{icon:FileText,label:'Documents'}
};
const fmtNum=(n:number|null|undefined)=>n==null?'—':n.toLocaleString();
const fmtSize=(n:number)=>n>=1e9?(n/1e9).toFixed(1)+' GB':n>=1e6?(n/1e6).toFixed(1)+' MB':n>=1e3?(n/1e3).toFixed(1)+' KB':n+' B';
const fmtDuration=(s:number)=>!isFinite(s)?'—':Math.floor(s/60)+':'+String(Math.round(s%60)).padStart(2,'0');
const isLong=(v:string)=>v.length>48||v.includes('\n');
const REP_LIMIT=500,TREE_LIMIT=200;

async function copyText(text:string){
 try{await navigator.clipboard.writeText(text);return;}catch{/* fall back below */}
 const area=document.createElement('textarea');area.value=text;area.style.position='fixed';area.style.opacity='0';
 document.body.appendChild(area);area.select();document.execCommand('copy');area.remove();
}
function matches(rule:FilterRule,value:string,type:FieldType){
 const v=value.trim(),q=rule.value.trim(),lv=v.toLowerCase(),lq=q.toLowerCase();
 switch(rule.op){
  case 'contains':return lv.includes(lq);
  case 'equals':return lv===lq;
  case 'not-equals':return lv!==lq;
  case 'starts':return lv.startsWith(lq);
  case 'gt':case 'lt':{
   if(!v)return false;
   const c=type==='integer'||type==='number'||type==='date'?compareValues(v,q,type):v.localeCompare(q,undefined,{numeric:true});
   return Number.isNaN(c)?false:rule.op==='gt'?c>0:c<0;
  }
  case 'empty':return v==='';
  case 'not-empty':return v!=='';
 }
}

export interface DataPreviewProps{
 dataset:DatasetRecord;preview:Preview|null;versionLabel:string;
 canLoadFull:boolean;loadingFull:boolean;onLoadFull:()=>void;
}

export default function DataPreview({dataset,preview,versionLabel,canLoadFull,loadingFull,onLoadFull}:DataPreviewProps){
 const columns=useMemo(()=>preview?.columns??[],[preview]);
 const rows=useMemo(()=>preview?.rows??[],[preview]);
 const types=useMemo(()=>inferTypes(columns,rows),[columns,rows]);
 const [view,setView]=useState<View>('table'),[rep,setRep]=useState<Representation>('csv');
 const [search,setSearch]=useState(''),[filters,setFilters]=useState<FilterRule[]>([]);
 const [sort,setSort]=useState<{column:string;dir:'asc'|'desc'}|null>(null);
 const [hidden,setHidden]=useState<Set<string>>(new Set()),[widths,setWidths]=useState<Record<string,number>>({});
 const [page,setPage]=useState(0),[pageSize,setPageSize]=useState(25);
 const [selected,setSelected]=useState<Set<number>>(new Set());
 const [active,setActive]=useState<{row:number;column:string}|null>(null);
 const [drawer,setDrawer]=useState<{row:number;column?:string}|null>(null);
 const [fullscreen,setFullscreen]=useState(false),[toast,setToast]=useState('');
 const [panel,setPanel]=useState<'filter'|'columns'|null>(null),[recordPos,setRecordPos]=useState(0);
 const toastTimer=useRef<number>(0);

 // Reset view state when a different dataset or a fuller preview is loaded.
 useEffect(()=>{setSelected(new Set());setActive(null);setDrawer(null);setPage(0);setRecordPos(0);},[preview]);
 useEffect(()=>{setSearch('');setFilters([]);setSort(null);setHidden(new Set());setWidths({});setView('table');},[dataset.id]);
 useEffect(()=>{setPage(0);setRecordPos(0);},[search,filters,sort]);
 useEffect(()=>{
  if(!fullscreen)return;
  const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!drawer)setFullscreen(false);};
  window.addEventListener('keydown',onKey);document.body.classList.add('no-scroll');
  return()=>{window.removeEventListener('keydown',onKey);document.body.classList.remove('no-scroll');};
 },[fullscreen,drawer]);

 const notify=useCallback((message:string)=>{setToast(message);window.clearTimeout(toastTimer.current);toastTimer.current=window.setTimeout(()=>setToast(''),1600);},[]);
 const copy=useCallback(async(text:string,label:string)=>{await copyText(text);notify(label);},[notify]);

 const visible=useMemo(()=>columns.filter(c=>!hidden.has(c)),[columns,hidden]);
 const ordered=useMemo(()=>{
  const q=search.trim().toLowerCase();
  let idx=rows.map((_,i)=>i).filter(i=>{
   const row=rows[i];
   if(q&&!visible.some(c=>(row[c]??'').toLowerCase().includes(q)))return false;
   return filters.every(f=>matches(f,row[f.column]??'',types[f.column]));
  });
  if(sort){
   const t=types[sort.column],dir=sort.dir==='asc'?1:-1;
   idx=[...idx].sort((a,b)=>dir*compareValues(rows[a][sort.column]??'',rows[b][sort.column]??'',t)||a-b);
  }
  return idx;
 },[rows,visible,search,filters,sort,types]);
 const pages=Math.max(1,Math.ceil(ordered.length/pageSize));
 const pageIdx=ordered.slice(page*pageSize,page*pageSize+pageSize);
 const media=useMemo(()=>collectMedia(columns,rows,ordered),[columns,rows,ordered]);
 const nested=columns.some(c=>types[c]==='json')||dataset.format==='json'||dataset.format==='jsonl';
 const kinds=useMemo(()=>(Object.keys(MEDIA_META) as MediaKind[]).filter(k=>media.some(m=>m.kind===k)),[media]);
 const total=dataset.rows??preview?.estimatedTotal??null;
 const loaded=rows.length;

 const rowJson=(i:number)=>JSON.stringify(recordOf(visible,rows[i]),null,2);
 const selectedTsv=()=>{
  const list=ordered.filter(i=>selected.has(i));
  return [visible.join('\t'),...list.map(i=>visible.map(c=>(rows[i][c]??'').replace(/\t|\r?\n/g,' ')).join('\t'))].join('\n');
 };
 const toggleSort=(column:string)=>setSort(s=>!s||s.column!==column?{column,dir:'asc'}:s.dir==='asc'?{column,dir:'desc'}:null);
 const allOnPage=pageIdx.length>0&&pageIdx.every(i=>selected.has(i));
 const togglePage=()=>setSelected(s=>{const n=new Set(s);pageIdx.forEach(i=>allOnPage?n.delete(i):n.add(i));return n;});
 const toggleRow=(i:number)=>setSelected(s=>{const n=new Set(s);if(n.has(i))n.delete(i);else n.add(i);return n;});

 function onGridKey(e:ReactKeyboardEvent<HTMLDivElement>){
  if(!active)return;
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='c'&&!window.getSelection()?.toString()){e.preventDefault();void copy(rows[active.row][active.column]??'','Cell copied');return;}
  const r=pageIdx.indexOf(active.row),c=visible.indexOf(active.column);
  const move=(dr:number,dc:number)=>{
   const nr=pageIdx[Math.min(pageIdx.length-1,Math.max(0,r+dr))],nc=visible[Math.min(visible.length-1,Math.max(0,c+dc))];
   if(nr!==undefined&&nc!==undefined){e.preventDefault();setActive({row:nr,column:nc});}
  };
  if(e.key==='ArrowDown')move(1,0);else if(e.key==='ArrowUp')move(-1,0);
  else if(e.key==='ArrowRight')move(0,1);else if(e.key==='ArrowLeft')move(0,-1);
  else if(e.key==='Enter'){e.preventDefault();setDrawer({row:active.row,column:active.column});}
 }
 function startResize(e:ReactPointerEvent<HTMLSpanElement>,column:string){
  e.preventDefault();e.stopPropagation();
  const startX=e.clientX,startW=widths[column]??TYPE_META[types[column]].width,target=e.currentTarget;
  target.setPointerCapture(e.pointerId);
  const onMove=(ev:PointerEvent)=>setWidths(w=>({...w,[column]:Math.min(720,Math.max(72,startW+ev.clientX-startX))}));
  const onUp=()=>{target.removeEventListener('pointermove',onMove);target.removeEventListener('pointerup',onUp);};
  target.addEventListener('pointermove',onMove);target.addEventListener('pointerup',onUp);
 }

 const VIEWS:{id:View;label:string;icon:typeof Hash;disabled?:string}[]=[
  {id:'table',label:'Table',icon:Table2},
  {id:'record',label:'Records',icon:Rows3},
  {id:'tree',label:'JSON tree',icon:Network},
  {id:'media',label:'Media',icon:ImageIcon,disabled:kinds.length?undefined:'No image, audio, video or document references detected in the loaded records'},
  {id:'raw',label:'Formats',icon:Code2}
 ];

 if(!preview||!columns.length)return <div className="dp dp-empty-state"><div className="empty-icon"><FileText size={22}/></div><h3>No preview available</h3>
  <p>{preview?.message||'The original file is stored, but no structured preview could be produced for it.'}</p>
  {canLoadFull&&<button type="button" className="btn primary" onClick={onLoadFull} disabled={loadingFull}>{loadingFull?<Loader2 size={15} className="spin"/>:null}Load records</button>}</div>;

 return <section className={'dp'+(fullscreen?' dp-fullscreen':'')} aria-label="Data preview">
  <header className="dp-head">
   <div className="dp-title">
    <div className="dp-title-row"><h2>Data Preview</h2><span className="pill pill-accent">{versionLabel}</span>{preview.sampled&&<span className="pill">Sample</span>}</div>
    <p title={dataset.name}>{dataset.name}</p>
   </div>
   <div className="dp-head-actions">
    <label className="search-field"><Search size={15}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search records" aria-label="Search records"/>{search&&<button type="button" onClick={()=>setSearch('')} aria-label="Clear search"><X size={14}/></button>}</label>
    <div className="segmented" role="tablist" aria-label="Preview view">{VIEWS.map(v=><button key={v.id} type="button" role="tab" aria-selected={view===v.id} disabled={!!v.disabled} title={v.disabled||v.label} onClick={()=>setView(v.id)}><v.icon size={14}/><span>{v.label}</span></button>)}</div>
    <button type="button" className="icon-btn" onClick={()=>setFullscreen(f=>!f)} aria-label={fullscreen?'Exit full screen':'Full screen'} title={fullscreen?'Exit full screen (Esc)':'Full screen'}>{fullscreen?<Minimize2 size={16}/>:<Maximize2 size={16}/>}</button>
   </div>
  </header>
  <div className="dp-stats">
   <div><span>Total records</span><b>{fmtNum(total)}</b></div>
   <div><span>Fields</span><b>{fmtNum(columns.length)}</b></div>
   <div><span>Dataset size</span><b>{fmtSize(dataset.size)}</b></div>
   <div><span>Loaded</span><b>{fmtNum(loaded)}{total!=null&&loaded<total?<em> of {fmtNum(total)}</em>:null}</b></div>
   <div className="dp-modalities"><span>Content</span><div>
    <span className="chip on"><Table2 size={12}/>Tabular</span>
    {nested&&<span className="chip on"><Braces size={12}/>Nested</span>}
    {kinds.map(k=>{const M=MEDIA_META[k];return <span key={k} className="chip on"><M.icon size={12}/>{M.label}</span>;})}
   </div></div>
   {canLoadFull&&total!=null&&loaded<total&&<button type="button" className="btn secondary dp-load" onClick={onLoadFull} disabled={loadingFull}>{loadingFull?<Loader2 size={14} className="spin"/>:<Download size={14}/>}Load all {fmtNum(total)} records</button>}
  </div>

  {view==='table'&&<>
   <div className="dp-toolbar">
    <div className="dp-toolbar-group">
     <button type="button" className={'tool-btn'+(panel==='filter'||filters.length?' on':'')} onClick={()=>setPanel(p=>p==='filter'?null:'filter')}><Filter size={14}/>Filter{filters.length?<span className="count">{filters.length}</span>:null}</button>
     <button type="button" className={'tool-btn'+(panel==='columns'||hidden.size?' on':'')} onClick={()=>setPanel(p=>p==='columns'?null:'columns')}><Columns3 size={14}/>Columns{hidden.size?<span className="count">{visible.length}/{columns.length}</span>:null}</button>
     {sort&&<button type="button" className="tool-btn on" onClick={()=>setSort(null)} title="Clear sorting">{sort.dir==='asc'?<ArrowUp size={14}/>:<ArrowDown size={14}/>}<span className="truncate">{sort.column}</span><X size={12}/></button>}
    </div>
    <div className="dp-toolbar-group">
     <button type="button" className="tool-btn" disabled={!active} onClick={()=>active&&void copy(rows[active.row][active.column]??'','Cell copied')}><Copy size={14}/>Copy cell</button>
     <button type="button" className="tool-btn" disabled={!active} onClick={()=>active&&void copy(rowJson(active.row),'Row copied as JSON')}><Copy size={14}/>Copy row</button>
     <button type="button" className="tool-btn" disabled={!selected.size} onClick={()=>void copy(selectedTsv(),selected.size+' rows copied')}><Copy size={14}/>Copy selected{selected.size?<span className="count">{selected.size}</span>:null}</button>
    </div>
   </div>
   {panel==='filter'&&<FilterPanel columns={columns} types={types} filters={filters} setFilters={setFilters}/>}
   {panel==='columns'&&<div className="dp-panel dp-columns">
    <div className="dp-panel-head"><b>Visible columns</b><div><button type="button" onClick={()=>setHidden(new Set())}>Show all</button><button type="button" onClick={()=>setWidths({})}>Reset widths</button></div></div>
    <div className="column-list">{columns.map(c=>{const T=TYPE_META[types[c]];return <label key={c} className="check-row"><input type="checkbox" checked={!hidden.has(c)} disabled={!hidden.has(c)&&visible.length===1} onChange={()=>setHidden(h=>{const n=new Set(h);if(n.has(c))n.delete(c);else n.add(c);return n;})}/><T.icon size={13}/><span className="truncate">{c}</span></label>;})}</div>
   </div>}
   {filters.length>0&&panel!=='filter'&&<div className="filter-chips">{filters.map(f=><span key={f.id} className="filter-chip"><b>{f.column}</b> {OPS.find(o=>o.id===f.op)?.label} {OPS.find(o=>o.id===f.op)?.needsValue&&<q>{f.value}</q>}<button type="button" aria-label="Remove filter" onClick={()=>setFilters(fs=>fs.filter(x=>x.id!==f.id))}><X size={12}/></button></span>)}<button type="button" className="link-btn" onClick={()=>setFilters([])}>Clear all</button></div>}

   <div className="dp-grid" tabIndex={0} onKeyDown={onGridKey} aria-label="Records table, use arrow keys to move between cells">
    <table className="grid" style={{width:76+visible.reduce((n,c)=>n+(widths[c]??TYPE_META[types[c]].width),0)}}>
     <colgroup><col style={{width:76}}/>{visible.map(c=><col key={c} style={{width:widths[c]??TYPE_META[types[c]].width}}/>)}</colgroup>
     <thead><tr>
      <th className="grid-index"><label className="grid-check"><input type="checkbox" checked={allOnPage} onChange={togglePage} aria-label="Select all rows on this page"/></label><span>#</span></th>
      {visible.map(c=>{const T=TYPE_META[types[c]],s=sort?.column===c?sort.dir:null;return <th key={c} aria-sort={s==='asc'?'ascending':s==='desc'?'descending':'none'}>
       <button type="button" className="th-btn" onClick={()=>toggleSort(c)} title={c+' · '+T.label+' · click to sort'}>
        <span className="type-badge" title={T.label}><T.icon size={11}/></span><span className="truncate">{c}</span>
        <span className={'sort-ind'+(s?' on':'')}>{s==='asc'?<ArrowUp size={12}/>:s==='desc'?<ArrowDown size={12}/>:<ArrowUpDown size={12}/>}</span>
       </button><span className="resizer" onPointerDown={e=>startResize(e,c)} role="separator" aria-orientation="vertical" aria-label={'Resize '+c}/>
      </th>;})}
     </tr></thead>
     <tbody>{pageIdx.map(i=>{const row=rows[i],isSel=selected.has(i);return <tr key={i} className={isSel?'selected':''}>
      <td className="grid-index"><label className="grid-check"><input type="checkbox" checked={isSel} onChange={()=>toggleRow(i)} aria-label={'Select row '+(i+1)}/></label><span>{i+1}</span></td>
      {visible.map(c=>{const v=row[c]??'',on=active?.row===i&&active.column===c,t=types[c];return <td key={c} className={(on?'active ':'')+(t==='integer'||t==='number'?'num':'')}
       onClick={()=>setActive({row:i,column:c})} onDoubleClick={()=>setDrawer({row:i,column:c})}>
       <div className="cell">{v===''?<span className="null">null</span>:<span className="truncate">{v}</span>}
        {(isLong(v)||t==='json')&&<button type="button" className="cell-expand" onClick={e=>{e.stopPropagation();setDrawer({row:i,column:c});}} aria-label="Expand cell" title="Expand"><PanelRightOpen size={12}/></button>}</div>
      </td>;})}
     </tr>;})}</tbody>
    </table>
    {!pageIdx.length&&<div className="grid-empty"><Search size={18}/><b>No records match</b><span>Adjust the search or filters to see records.</span></div>}
   </div>
   <footer className="dp-foot">
    <div className="dp-foot-left">
     <label className="rows-select">Rows<select value={pageSize} onChange={e=>{setPageSize(Number(e.target.value));setPage(0);}}>{[25,50,100,250].map(n=><option key={n} value={n}>{n}</option>)}</select></label>
     <span className="muted-text">{ordered.length?fmtNum(page*pageSize+1)+'–'+fmtNum(Math.min(ordered.length,(page+1)*pageSize)):'0'} of {fmtNum(ordered.length)}{ordered.length!==loaded?' filtered':''}</span>
     {selected.size>0&&<span className="sel-info">{selected.size} selected<button type="button" onClick={()=>setSelected(new Set())}>Clear</button></span>}
    </div>
    <div className="pager">
     <button type="button" onClick={()=>setPage(0)} disabled={page===0} aria-label="First page"><ChevronsLeft size={15}/></button>
     <button type="button" onClick={()=>setPage(p=>p-1)} disabled={page===0} aria-label="Previous page"><ChevronLeft size={15}/></button>
     <span>Page {page+1} / {pages}</span>
     <button type="button" onClick={()=>setPage(p=>p+1)} disabled={page>=pages-1} aria-label="Next page"><ChevronRight size={15}/></button>
     <button type="button" onClick={()=>setPage(pages-1)} disabled={page>=pages-1} aria-label="Last page"><ChevronsRight size={15}/></button>
    </div>
   </footer>
  </>}

  {view==='raw'&&<RepresentationView kind={rep} setKind={setRep} columns={visible} rows={ordered.slice(0,REP_LIMIT).map(i=>rows[i])} total={ordered.length} types={types} name={dataset.name} copy={copy}/>}
  {view==='tree'&&<TreeView columns={visible} rows={rows} order={ordered} copy={copy}/>}
  {view==='record'&&<RecordView columns={visible} rows={rows} order={ordered} types={types} pos={Math.min(recordPos,Math.max(0,ordered.length-1))} setPos={setRecordPos} copy={copy}/>}
  {view==='media'&&kinds.length>0&&<MediaView media={media} kinds={kinds} rows={rows} columns={columns}/>}

  {drawer&&createPortal(<DetailDrawer index={drawer.row} focus={drawer.column} columns={columns} row={rows[drawer.row]} types={types}
   position={ordered.indexOf(drawer.row)} count={ordered.length}
   onStep={d=>{const p=ordered.indexOf(drawer.row)+d;if(p>=0&&p<ordered.length)setDrawer({row:ordered[p],column:drawer.column});}}
   onClose={()=>setDrawer(null)} copy={copy}/>,document.body)}
  {createPortal(<div className={'dp-toast'+(toast?' show':'')} role="status" aria-live="polite"><Check size={14}/>{toast}</div>,document.body)}
 </section>;
}

function FilterPanel({columns,types,filters,setFilters}:{columns:string[];types:Record<string,FieldType>;filters:FilterRule[];setFilters:(fn:(f:FilterRule[])=>FilterRule[])=>void}){
 const [column,setColumn]=useState(columns[0]??''),[op,setOp]=useState<Op>('contains'),[value,setValue]=useState('');
 const needs=OPS.find(o=>o.id===op)?.needsValue;
 const add=()=>{if(!column||(needs&&!value.trim()))return;setFilters(f=>[...f,{id:Date.now(),column,op,value}]);setValue('');};
 return <div className="dp-panel dp-filter">
  <div className="filter-form" onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();add();}}}>
   <select value={column} onChange={e=>setColumn(e.target.value)} aria-label="Filter column">{columns.map(c=><option key={c} value={c}>{c}</option>)}</select>
   <select value={op} onChange={e=>setOp(e.target.value as Op)} aria-label="Filter condition">{OPS.map(o=><option key={o.id} value={o.id}>{o.label}</option>)}</select>
   <input value={value} onChange={e=>setValue(e.target.value)} disabled={!needs} placeholder={needs?(types[column]==='date'?'YYYY-MM-DD':'Value'):'No value needed'} aria-label="Filter value"/>
   <button type="button" className="btn primary sm" onClick={add} disabled={!column||(needs&&!value.trim())}><Plus size={14}/>Add filter</button>
  </div>
  {filters.length>0&&<div className="filter-chips inside">{filters.map(f=><span key={f.id} className="filter-chip"><b>{f.column}</b> {OPS.find(o=>o.id===f.op)?.label} {OPS.find(o=>o.id===f.op)?.needsValue&&<q>{f.value}</q>}<button type="button" aria-label="Remove filter" onClick={()=>setFilters(fs=>fs.filter(x=>x.id!==f.id))}><X size={12}/></button></span>)}<button type="button" className="link-btn" onClick={()=>setFilters(()=>[])}>Clear all</button></div>}
 </div>;
}

function RepresentationView({kind,setKind,columns,rows,total,types,name,copy}:{kind:Representation;setKind:(k:Representation)=>void;columns:string[];rows:Row[];total:number;types:Record<string,FieldType>;name:string;copy:(t:string,l:string)=>Promise<void>}){
 const text=useMemo(()=>represent(kind,columns,rows,types,tableNameOf(name)),[kind,columns,rows,types,name]);
 const label=REPRESENTATIONS.find(r=>r.id===kind)?.label||kind;
 const ext:Record<Representation,string>={csv:'csv',tsv:'tsv',json:'json',jsonl:'jsonl',xml:'xml',yaml:'yaml',markdown:'md',sql:'sql'};
 const download=()=>{
  const href=URL.createObjectURL(new Blob([text],{type:'text/plain'})),a=document.createElement('a');
  a.href=href;a.download=name.replace(/\.[^.]+$/,'')+'_view.'+ext[kind];document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(href),2000);
 };
 const lines=text.split('\n');
 return <div className="rep">
  <div className="dp-toolbar">
   <div className="rep-tabs" role="tablist" aria-label="Representation">{REPRESENTATIONS.map(r=><button key={r.id} type="button" role="tab" aria-selected={kind===r.id} onClick={()=>setKind(r.id)}>{r.label}</button>)}</div>
   <div className="dp-toolbar-group"><button type="button" className="tool-btn" onClick={()=>void copy(text,label+' copied')}><Copy size={14}/>Copy</button><button type="button" className="tool-btn" onClick={download}><Download size={14}/>Download</button></div>
  </div>
  <div className="rep-note">Generated from {rows.length.toLocaleString()} of {total.toLocaleString()} records in the current view{rows.length<total?' (limited to the first '+REP_LIMIT+')':''} · {columns.length} visible fields · original values, not converted.</div>
  <div className="code-view"><pre><code>{lines.map((l,i)=><span key={i} className="code-line"><span className="ln">{i+1}</span>{l||' '}{'\n'}</span>)}</code></pre></div>
 </div>;
}

const pathJoin=(base:string,key:string|number)=>typeof key==='number'?base+'['+key+']':/^[A-Za-z_$][\w$]*$/.test(key)?base+'.'+key:base+'['+JSON.stringify(key)+']';
function contains(value:unknown,q:string,key=''):boolean{
 if(!q)return true;
 if(key.toLowerCase().includes(q))return true;
 if(value!==null&&typeof value==='object')return Object.entries(value as Record<string,unknown>).some(([k,v])=>contains(v,q,k));
 return String(value).toLowerCase().includes(q);
}
function TreeView({columns,rows,order,copy}:{columns:string[];rows:Row[];order:number[];copy:(t:string,l:string)=>Promise<void>}){
 const [q,setQ]=useState(''),[path,setPath]=useState('$'),[code,setCode]=useState(false);
 const list=useMemo(()=>order.slice(0,TREE_LIMIT),[order]);
 const data=useMemo(()=>list.map(i=>recordOf(columns,rows[i])),[list,columns,rows]);
 const query=q.trim().toLowerCase();
 return <div className="tree-view">
  <div className="dp-toolbar">
   <div className="dp-toolbar-group grow"><label className="search-field sm"><Search size={14}/><input value={q} onChange={e=>setQ(e.target.value)} placeholder="Search fields and values" aria-label="Search fields"/></label>
    <div className="path-bar" title={path}><span className="path-label">Path</span><code className="truncate">{path}</code><button type="button" onClick={()=>void copy(path,'Path copied')} aria-label="Copy path"><Copy size={12}/></button></div></div>
   <div className="segmented sm"><button type="button" aria-selected={!code} onClick={()=>setCode(false)}><Network size={13}/><span>Tree</span></button><button type="button" aria-selected={code} onClick={()=>setCode(true)}><Code2 size={13}/><span>Code</span></button></div>
  </div>
  <div className="rep-note">{list.length.toLocaleString()} of {order.length.toLocaleString()} records{order.length>TREE_LIMIT?' (first '+TREE_LIMIT+')':''}. JSON-encoded cells are expanded into objects and arrays.</div>
  {code?<div className="code-view"><pre><code>{JSON.stringify(data,null,2)}</code></pre></div>:
  <div className="tree" role="tree">{data.map((rec,n)=>contains(rec,query)&&<TreeNode key={list[n]} name={'['+list[n]+']'} value={rec} path={'$['+list[n]+']'} depth={0} query={query} selected={path} onSelect={setPath} open={n<3}/>)}
   {!data.some(r=>contains(r,query))&&<div className="grid-empty"><Search size={18}/><b>No fields match</b></div>}</div>}
 </div>;
}
function TreeNode({name,value,path,depth,query,selected,onSelect,open:initial=false}:{name:string;value:unknown;path:string;depth:number;query:string;selected:string;onSelect:(p:string)=>void;open?:boolean}){
 const isObj=value!==null&&typeof value==='object';
 const [open,setOpen]=useState(initial);
 const expanded=open||(!!query&&isObj);
 const entries=isObj?Object.entries(value as Record<string,unknown>):[];
 const isArr=Array.isArray(value);
 const tone=value===null||value===''?'null':typeof value==='number'?'num':typeof value==='boolean'?'bool':'str';
 return <div className="tree-node" role="treeitem" aria-expanded={isObj?expanded:undefined}>
  <div className={'tree-row'+(selected===path?' on':'')} style={{paddingLeft:10+depth*16}} onClick={()=>{onSelect(path);if(isObj)setOpen(!expanded);}}>
   {isObj?<ChevronRight size={13} className={'caret'+(expanded?' open':'')}/>:<span className="caret-sp"/>}
   <span className="tree-key">{name}</span>
   {isObj?<span className="tree-meta">{isArr?'Array('+entries.length+')':'{'+entries.length+'}'}</span>:<span className={'tree-val '+tone}>{value===''?'""':typeof value==='string'?JSON.stringify(value):String(value)}</span>}
  </div>
  {isObj&&expanded&&entries.map(([k,v])=>contains(v,query,k)&&<TreeNode key={k} name={isArr?'['+k+']':k} value={v} path={pathJoin(path,isArr?Number(k):k)} depth={depth+1} query={query} selected={selected} onSelect={onSelect}/>)}
 </div>;
}

function MediaThumb({item}:{item:MediaRef}){
 if(item.kind==='image')return <img src={item.url} alt={item.column+' for record '+(item.row+1)} loading="lazy" referrerPolicy="no-referrer"/>;
 if(item.kind==='video')return <video src={item.url} controls preload="metadata"/>;
 if(item.kind==='audio')return <audio src={item.url} controls preload="metadata"/>;
 return <a href={item.url} target="_blank" rel="noreferrer noopener" className="doc-link"><FileText size={15}/>{mediaFormatOf(item.url)} document<ExternalLink size={12}/></a>;
}
function RecordView({columns,rows,order,types,pos,setPos,copy}:{columns:string[];rows:Row[];order:number[];types:Record<string,FieldType>;pos:number;setPos:(n:number)=>void;copy:(t:string,l:string)=>Promise<void>}){
 if(!order.length)return <div className="grid-empty"><Search size={18}/><b>No records match</b></div>;
 const index=order[pos],row=rows[index];
 const mediaFields=columns.filter(c=>mediaKindOf(row[c]??''));
 const nestedFields=columns.filter(c=>!mediaFields.includes(c)&&parseJsonCell(row[c]??'')!==undefined);
 const textFields=columns.filter(c=>!mediaFields.includes(c)&&!nestedFields.includes(c)&&isLong(row[c]??''));
 const metaFields=columns.filter(c=>!mediaFields.includes(c)&&!nestedFields.includes(c)&&!textFields.includes(c));
 return <div className="record-view">
  <div className="dp-toolbar">
   <div className="dp-toolbar-group"><span className="record-pos">Record <b>{index+1}</b><span className="muted-text"> · {pos+1} of {order.length.toLocaleString()} in view</span></span></div>
   <div className="dp-toolbar-group">
    <button type="button" className="tool-btn" onClick={()=>void copy(JSON.stringify(recordOf(columns,row),null,2),'Record copied')}><Copy size={14}/>Copy record</button>
    <div className="pager"><button type="button" onClick={()=>setPos(pos-1)} disabled={pos===0} aria-label="Previous record"><ChevronLeft size={15}/></button><button type="button" onClick={()=>setPos(pos+1)} disabled={pos>=order.length-1} aria-label="Next record"><ChevronRight size={15}/></button></div>
   </div>
  </div>
  <div className={'record-body'+(mediaFields.length?' has-media':'')}>
   {mediaFields.length>0&&<div className="record-media">{mediaFields.map(c=>{const item:MediaRef={row:index,column:c,url:row[c].trim(),kind:mediaKindOf(row[c])!};return <figure key={c}><MediaThumb item={item}/><figcaption><span>{c}</span><span className="pill">{mediaFormatOf(item.url)}</span></figcaption></figure>;})}</div>}
   <div className="record-fields">
    {metaFields.length>0&&<RecordSection title="Shared metadata">{metaFields.map(c=><div key={c} className="kv-row"><span className="kv-key"><TypeIcon type={types[c]}/>{c}</span><span className={'kv-val'+((row[c]??'')===''?' null':'')}>{(row[c]??'')||'null'}</span></div>)}</RecordSection>}
    {textFields.length>0&&<RecordSection title="Associated text">{textFields.map(c=><div key={c} className="text-block"><div className="text-block-head"><span><TypeIcon type={types[c]}/>{c}</span><button type="button" onClick={()=>void copy(row[c],'Text copied')} aria-label={'Copy '+c}><Copy size={12}/></button></div><p>{row[c]}</p></div>)}</RecordSection>}
    {nestedFields.length>0&&<RecordSection title="Nested fields">{nestedFields.map(c=><div key={c} className="tree compact"><TreeNode name={c} value={parseJsonCell(row[c])} path={'$.'+c} depth={0} query="" selected="" onSelect={()=>undefined} open/></div>)}</RecordSection>}
    {mediaFields.length>0&&<RecordSection title="Linked media references">{mediaFields.map(c=><div key={c} className="kv-row"><span className="kv-key">{(()=>{const M=MEDIA_META[mediaKindOf(row[c])!];return <M.icon size={12}/>;})()}{c}</span><span className="kv-val mono truncate" title={row[c]}>{row[c].length>80?row[c].slice(0,80)+'…':row[c]}</span></div>)}</RecordSection>}
   </div>
  </div>
 </div>;
}
function RecordSection({title,children}:{title:string;children:ReactNode}){return <section className="record-section"><h4>{title}</h4>{children}</section>;}
function TypeIcon({type}:{type:FieldType}){const T=TYPE_META[type];return <span className="type-badge" title={T.label}><T.icon size={11}/></span>;}

function MediaView({media,kinds,rows,columns}:{media:MediaRef[];kinds:MediaKind[];rows:Row[];columns:string[]}){
 const [kind,setKind]=useState<MediaKind>(kinds[0]),[layout,setLayout]=useState<'grid'|'list'>('grid'),[viewer,setViewer]=useState<number|null>(null);
 useEffect(()=>{if(!kinds.includes(kind))setKind(kinds[0]);},[kinds,kind]);
 const items=media.filter(m=>m.kind===kind);
 const labelsOf=(m:MediaRef)=>columns.filter(c=>c!==m.column&&!mediaKindOf(rows[m.row][c]??'')&&(rows[m.row][c]??'').length>0&&(rows[m.row][c]??'').length<=40&&parseJsonCell(rows[m.row][c])===undefined).slice(0,4);
 const textOf=(m:MediaRef,re:RegExp)=>{const c=columns.find(x=>re.test(x)&&!mediaKindOf(rows[m.row][x]??''));return c?rows[m.row][c]:'';};
 return <div className="media-view">
  <div className="dp-toolbar">
   <div className="rep-tabs" role="tablist">{kinds.map(k=>{const M=MEDIA_META[k];return <button key={k} type="button" role="tab" aria-selected={kind===k} onClick={()=>setKind(k)}><M.icon size={13}/>{M.label}<span className="count">{media.filter(m=>m.kind===k).length}</span></button>;})}</div>
   {kind==='image'&&<div className="segmented sm"><button type="button" aria-selected={layout==='grid'} onClick={()=>setLayout('grid')} aria-label="Thumbnail grid"><LayoutGrid size={13}/><span>Grid</span></button><button type="button" aria-selected={layout==='list'} onClick={()=>setLayout('list')} aria-label="List view"><List size={13}/><span>List</span></button></div>}
  </div>
  {kind==='image'&&(layout==='grid'?<div className="gallery">{items.map((m,n)=><button type="button" key={m.row+m.column} className="gallery-item" onClick={()=>setViewer(n)}>
    <span className="thumb"><img src={m.url} alt={m.column+' for record '+(m.row+1)} loading="lazy" referrerPolicy="no-referrer"/></span>
    <span className="gallery-cap"><b>#{m.row+1}</b><span className="truncate">{labelsOf(m).map(c=>rows[m.row][c]).join(' · ')||m.column}</span></span></button>)}</div>
   :<div className="media-list">{items.map((m,n)=><button type="button" key={m.row+m.column} className="media-row" onClick={()=>setViewer(n)}><span className="thumb sm"><img src={m.url} alt="" loading="lazy" referrerPolicy="no-referrer"/></span><span className="media-row-main"><b>Record {m.row+1} · {m.column}</b><span className="labels">{labelsOf(m).map(c=><span key={c} className="label">{c}: {rows[m.row][c]}</span>)}</span></span><span className="pill">{mediaFormatOf(m.url)}</span></button>)}</div>)}
  {kind==='audio'&&<div className="media-list">{items.map(m=><AudioItem key={m.row+m.column} item={m} transcript={textOf(m,/transcript|caption|utterance|text/i)}/>)}</div>}
  {kind==='video'&&<div className="video-grid">{items.map(m=><VideoItem key={m.row+m.column} item={m}/>)}</div>}
  {kind==='document'&&<div className="media-list">{items.map(m=>{const text=textOf(m,/extracted|content|text|ocr/i);return <div key={m.row+m.column} className="doc-item"><div className="doc-head"><FileText size={16}/><b>Record {m.row+1} · {m.column}</b><span className="pill">{mediaFormatOf(m.url)}</span><a href={m.url} target="_blank" rel="noreferrer noopener" className="tool-btn">Open<ExternalLink size={12}/></a></div>
   {text?<p className="doc-text">{text}</p>:<p className="muted-text small">No extracted text field in this record. In-app page rendering needs a server-side document worker and is not available in this build.</p>}</div>;})}</div>}
  {viewer!==null&&items[viewer]&&createPortal(<ImageViewer item={items[viewer]} labels={labelsOf(items[viewer]).map(c=>[c,rows[items[viewer].row][c]] as [string,string])}
   sizeText={(()=>{const c=columns.find(x=>/(file_?)?size|bytes/i.test(x));return c?rows[items[viewer].row][c]:'';})()}
   position={viewer} count={items.length} onStep={d=>setViewer(v=>v===null?v:Math.min(items.length-1,Math.max(0,v+d)))} onClose={()=>setViewer(null)}/>,document.body)}
 </div>;
}
function AudioItem({item,transcript}:{item:MediaRef;transcript:string}){
 const [duration,setDuration]=useState<number|null>(null);
 return <div className="audio-item"><div className="doc-head"><Music size={16}/><b>Record {item.row+1} · {item.column}</b><span className="pill">{mediaFormatOf(item.url)}</span></div>
  <audio src={item.url} controls preload="metadata" onLoadedMetadata={e=>setDuration(e.currentTarget.duration)}/>
  <div className="meta-line"><span>Duration <b>{duration==null?'—':fmtDuration(duration)}</b></span><span>Sample rate <b>Not reported</b></span><span>Channels <b>Not reported</b></span><span>Waveform <b>Not available</b></span></div>
  {transcript&&<p className="doc-text">{transcript}</p>}</div>;
}
function VideoItem({item}:{item:MediaRef}){
 const [meta,setMeta]=useState<{d:number;w:number;h:number}|null>(null);
 return <figure className="video-item"><video src={item.url} controls preload="metadata" onLoadedMetadata={e=>setMeta({d:e.currentTarget.duration,w:e.currentTarget.videoWidth,h:e.currentTarget.videoHeight})}/>
  <figcaption><b>Record {item.row+1} · {item.column}</b><div className="meta-line"><span>Duration <b>{meta?fmtDuration(meta.d):'—'}</b></span><span>Resolution <b>{meta&&meta.w?meta.w+'×'+meta.h:'—'}</b></span><span>Format <b>{mediaFormatOf(item.url)}</b></span><span>Frame rate / codec <b>Not reported</b></span></div></figcaption></figure>;
}
function ImageViewer({item,labels,sizeText,position,count,onStep,onClose}:{item:MediaRef;labels:[string,string][];sizeText:string;position:number;count:number;onStep:(d:number)=>void;onClose:()=>void}){
 const [zoom,setZoom]=useState(1),[dims,setDims]=useState<{w:number;h:number}|null>(null);
 useEffect(()=>{setZoom(1);setDims(null);},[item.url]);
 useEffect(()=>{const k=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();if(e.key==='ArrowRight')onStep(1);if(e.key==='ArrowLeft')onStep(-1);};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[onClose,onStep]);
 return <div className="viewer" role="dialog" aria-modal="true" aria-label="Image viewer">
  <div className="viewer-stage" onWheel={e=>setZoom(z=>Math.min(6,Math.max(.25,z-(e.deltaY>0?.15:-.15))))}>
   <img src={item.url} alt={item.column} style={{transform:'scale('+zoom+')'}} referrerPolicy="no-referrer" onLoad={e=>setDims({w:e.currentTarget.naturalWidth,h:e.currentTarget.naturalHeight})}/>
   <div className="viewer-controls"><button type="button" onClick={()=>setZoom(z=>Math.max(.25,z-.25))} aria-label="Zoom out"><ZoomOut size={16}/></button><span>{Math.round(zoom*100)}%</span><button type="button" onClick={()=>setZoom(z=>Math.min(6,z+.25))} aria-label="Zoom in"><ZoomIn size={16}/></button><button type="button" onClick={()=>setZoom(1)}>Fit</button></div>
   <button type="button" className="viewer-nav prev" onClick={()=>onStep(-1)} disabled={position===0} aria-label="Previous image"><ChevronLeft size={20}/></button>
   <button type="button" className="viewer-nav next" onClick={()=>onStep(1)} disabled={position>=count-1} aria-label="Next image"><ChevronRight size={20}/></button>
  </div>
  <aside className="viewer-side">
   <div className="viewer-side-head"><div><span className="eyebrow">IMAGE {position+1} OF {count}</span><h3>Record {item.row+1}</h3></div><button type="button" className="icon-btn" onClick={onClose} aria-label="Close viewer"><X size={18}/></button></div>
   <div className="kv-row"><span className="kv-key">Field</span><span className="kv-val">{item.column}</span></div>
   <div className="kv-row"><span className="kv-key">Dimensions</span><span className="kv-val">{dims?dims.w+' × '+dims.h+' px':'—'}</span></div>
   <div className="kv-row"><span className="kv-key">Format</span><span className="kv-val">{mediaFormatOf(item.url)}</span></div>
   <div className="kv-row"><span className="kv-key">File size</span><span className="kv-val">{sizeText||'Not provided'}</span></div>
   <h4 className="side-sub">Labels &amp; metadata</h4>
   {labels.length?labels.map(([k,v])=><div key={k} className="kv-row"><span className="kv-key">{k}</span><span className="kv-val">{v}</span></div>):<p className="muted-text small">No labels in this record.</p>}
  </aside>
 </div>;
}

function DetailDrawer({index,focus,columns,row,types,position,count,onStep,onClose,copy}:{index:number;focus?:string;columns:string[];row:Row;types:Record<string,FieldType>;position:number;count:number;onStep:(d:number)=>void;onClose:()=>void;copy:(t:string,l:string)=>Promise<void>}){
 const focusRef=useRef<HTMLDivElement>(null);
 const [collapsed,setCollapsed]=useState<Set<string>>(new Set());
 useEffect(()=>{focusRef.current?.scrollIntoView({block:'nearest'});},[index,focus]);
 useEffect(()=>{const k=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[onClose]);
 return <>
  <button type="button" className="drawer-scrim" aria-label="Close record details" onClick={onClose}/>
  <aside className="drawer" role="dialog" aria-modal="true" aria-label={'Record '+(index+1)+' details'}>
   <div className="drawer-head">
    <div><span className="eyebrow">RECORD DETAIL</span><h3>Record {index+1}</h3><span className="muted-text small">{position>=0?(position+1)+' of '+count.toLocaleString()+' in view':'Outside current filter'}</span></div>
    <div className="drawer-actions"><div className="pager"><button type="button" onClick={()=>onStep(-1)} disabled={position<=0} aria-label="Previous record"><ChevronLeft size={15}/></button><button type="button" onClick={()=>onStep(1)} disabled={position<0||position>=count-1} aria-label="Next record"><ChevronRight size={15}/></button></div>
     <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={18}/></button></div>
   </div>
   <div className="drawer-tools"><button type="button" className="tool-btn" onClick={()=>void copy(JSON.stringify(recordOf(columns,row),null,2),'Record copied as JSON')}><Copy size={14}/>Copy record</button></div>
   <div className="drawer-body">{columns.map(c=>{const v=row[c]??'',json=parseJsonCell(v),kind=mediaKindOf(v),isFocus=c===focus,closed=collapsed.has(c);
    return <div key={c} ref={isFocus?focusRef:undefined} className={'field'+(isFocus?' focus':'')}>
     <div className="field-head"><button type="button" className="field-toggle" onClick={()=>setCollapsed(s=>{const n=new Set(s);if(n.has(c))n.delete(c);else n.add(c);return n;})}><ChevronDown size={13} className={closed?'rot':''}/><TypeIcon type={types[c]}/><span className="truncate">{c}</span></button>
      <span className="field-meta">{v.length.toLocaleString()} chars</span><button type="button" className="icon-btn sm" onClick={()=>void copy(v,'Value copied')} aria-label={'Copy '+c}><Copy size={13}/></button></div>
     {!closed&&(v===''?<div className="field-val null">null</div>:json!==undefined?<div className="tree compact"><TreeNode name={c} value={json} path={'$.'+c} depth={0} query="" selected="" onSelect={()=>undefined} open/></div>
      :kind&&kind!=='document'?<div className="field-media"><MediaThumb item={{row:index,column:c,url:v.trim(),kind}}/></div>
      :<div className="field-val">{v}</div>)}
    </div>;})}</div>
  </aside>
 </>;
}
