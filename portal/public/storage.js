'use strict';
// Each transaction commits a single ordered fragment; no media requests to server.
const LocalMedia=(()=>{
 let dbp;
 function db(){return dbp??=new Promise((resolve,reject)=>{const r=indexedDB.open('screenmic-local-v1',1);r.onupgradeneeded=()=>{r.result.createObjectStore('records',{keyPath:'id'});r.result.createObjectStore('chunks',{keyPath:['id','seq']})};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
 async function tx(stores,mode,fn){const d=await db();return new Promise((res,rej)=>{const t=d.transaction(stores,mode);let result;try{result=fn(t)}catch(e){t.abort();rej(e);return}t.oncomplete=()=>res(result?.result);t.onerror=()=>rej(t.error);t.onabort=()=>rej(t.error||Error('Хранилище недоступно'))})}
 const range=id=>IDBKeyRange.bound([id,0],[id,Number.MAX_SAFE_INTEGER]);
 async function create(meta){await tx(['records'],'readwrite',t=>t.objectStore('records').add(meta));return meta}
 async function append(meta,blob){const next={...meta,count:meta.count+1,size:meta.size+blob.size};await tx(['records','chunks'],'readwrite',t=>{t.objectStore('chunks').add({id:meta.id,seq:meta.count,blob});t.objectStore('records').put(next)});Object.assign(meta,next)}
 async function mark(meta,state){meta.state=state;await tx(['records'],'readwrite',t=>t.objectStore('records').put(meta))}
 async function get(id){return await tx(['records'],'readonly',t=>t.objectStore('records').get(id))}
 async function read(id,seq){return (await tx(['chunks'],'readonly',t=>t.objectStore('chunks').get([id,seq])))?.blob}
 async function list(){return await tx(['records'],'readonly',t=>t.objectStore('records').getAll())}
 async function remove(id){await tx(['records','chunks'],'readwrite',t=>{t.objectStore('chunks').delete(range(id));t.objectStore('records').delete(id)})}
 async function each(id,fn){const d=await db();let seq=0;for(;;){const row=await tx(['chunks'],'readonly',t=>t.objectStore('chunks').get([id,seq++]));if(!row)break;await fn(row.blob)}}
 async function save(meta,handle){if(handle){let w=await handle.createWritable();try{await each(meta.id,b=>w.write(b));await w.close()}catch(e){await w.abort().catch(()=>{});throw e}}else{const parts=[];await each(meta.id,b=>parts.push(b));download(new Blob(parts,{type:meta.mime}),meta.name)}}
 function download(blob,name){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)}
 return {create,append,mark,list,get,read,remove,each,save,download};
})();
