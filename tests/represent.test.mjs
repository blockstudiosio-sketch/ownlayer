import test from 'node:test';
import assert from 'node:assert/strict';
import {inferType,inferTypes,compareValues,mediaKindOf,mediaFormatOf,represent,tableNameOf,parseJsonCell,collectMedia} from '../src/preview/represent.ts';

const columns=['id','name','meta'];
const rows=[{id:'1',name:'Asha, "A"',meta:'{"k":[1,2]}'},{id:'2',name:"O'Neil|x\ny",meta:''}];
const types=inferTypes(columns,rows);

test('detects field types from loaded values',()=>{
 assert.equal(inferType(['1','2','']),'integer');
 assert.equal(inferType(['1.5','2']),'number');
 assert.equal(inferType(['Yes','no']),'boolean');
 assert.equal(inferType(['2026-10-01','2026-10-02T10:00:00Z']),'date');
 assert.equal(inferType(['{"a":1}','[1]']),'json');
 assert.equal(inferType(['https://x.io/a.png']),'url');
 assert.equal(inferType(['','  ']),'empty');
 assert.equal(types.meta,'json');
 assert.equal(parseJsonCell('plain'),undefined);
});

test('sorts numerically and keeps empty values last',()=>{
 const sorted=['10','','2'].sort((a,b)=>compareValues(a,b,'integer'));
 assert.deepEqual(sorted,['2','10','']);
});

test('classifies media references only for URLs',()=>{
 assert.equal(mediaKindOf('https://cdn.io/a/photo.JPG?w=2'),'image');
 assert.equal(mediaKindOf('data:image/svg+xml,%3Csvg%3E'),'image');
 assert.equal(mediaKindOf('https://x.io/clip.mp4'),'video');
 assert.equal(mediaKindOf('https://x.io/a.wav'),'audio');
 assert.equal(mediaKindOf('https://x.io/a.pdf'),'document');
 assert.equal(mediaKindOf('photo.png'),null);
 assert.equal(mediaKindOf("data:image/svg+xml,%3Csvg xmlns='x' width='2'%3E"),'image');
 assert.equal(inferType(['data:image/png;base64,AAA']),'url');
 assert.equal(mediaFormatOf('data:image/svg+xml,abc'),'SVG');
 assert.equal(collectMedia(['u'],[{u:'https://a.io/x.png'},{u:'n/a'}],[0,1]).length,1);
});

test('CSV and TSV representations escape structure characters',()=>{
 assert.equal(represent('csv',columns,rows,types).split('\n')[1],'1,"Asha, ""A""","{""k"":[1,2]}"');
 assert.ok(represent('tsv',columns,rows,types).includes("O'Neil|x\\ny"));
});

test('JSON representations restore nested values',()=>{
 const json=JSON.parse(represent('json',columns,rows,types));
 assert.deepEqual(json[0].meta,{k:[1,2]});
 const lines=represent('jsonl',columns,rows,types).split('\n');
 assert.equal(lines.length,2);
 assert.equal(JSON.parse(lines[1]).name,"O'Neil|x\ny");
});

test('XML, YAML and Markdown are escaped',()=>{
 const xml=represent('xml',columns,rows,types);
 assert.ok(xml.includes('Asha, &quot;A&quot;'));
 assert.ok(represent('yaml',columns,rows,types).startsWith('- "id": "1"'));
 const md=represent('markdown',columns,rows,types);
 assert.ok(md.includes("O'Neil\\|x<br>y"));
});

test('SQL uses inferred types, quoting and NULLs',()=>{
 const sql=represent('sql',columns,rows,types,tableNameOf('2026 Orders.csv'));
 assert.ok(sql.startsWith('CREATE TABLE "t_2026_orders"'));
 assert.ok(sql.includes('"id" BIGINT'));
 assert.ok(sql.includes("'O''Neil|x\ny'"));
 assert.ok(sql.includes('(2, ')&&sql.includes('NULL)'));
});
