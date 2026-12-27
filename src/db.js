import {unlinkIdeaReferences} from "./relations.js";
const DB_NAME="fikraty-local", VERSION=3;
function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,VERSION);req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains("ideas")){const s=db.createObjectStore("ideas",{keyPath:"id"});s.createIndex("updatedAt","updatedAt");s.createIndex("favorite","favorite");}for(const name of ["projects","tasks"])if(!db.objectStoreNames.contains(name)){const s=db.createObjectStore(name,{keyPath:"id"});s.createIndex("updatedAt","updatedAt");}if(!db.objectStoreNames.contains("meta"))db.createObjectStore("meta",{keyPath:"key"});};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
async function run(name,mode,fn){const db=await openDB();return new Promise((resolve,reject)=>{const tx=db.transaction(name,mode);let req;try{req=fn(tx.objectStore(name));}catch(e){db.close();reject(e);return;}tx.oncomplete=()=>{resolve(req?.result);db.close();};tx.onerror=()=>{reject(tx.error);db.close();};tx.onabort=()=>{reject(tx.error||new Error("تم إلغاء العملية"));db.close();};});}
export const listIdeas=()=>run("ideas","readonly",s=>s.getAll());
export const saveIdea=x=>run("ideas","readwrite",s=>s.put(x));
export async function removeIdea(id){
  const db=await openDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(["ideas","projects","tasks"],"readwrite");
    const ideas=tx.objectStore("ideas"),projects=tx.objectStore("projects"),tasks=tx.objectStore("tasks");
    const projectReq=projects.getAll(),taskReq=tasks.getAll();
    let completed=0;
    const finish=()=>{
      if(++completed!==2)return;
      const linked=unlinkIdeaReferences(projectReq.result,taskReq.result,id);
      linked.projects.forEach((project,index)=>{if(project!==projectReq.result[index])projects.put(project);});
      linked.tasks.forEach((task,index)=>{if(task!==taskReq.result[index])tasks.put(task);});
      ideas.delete(id);
    };
    projectReq.onsuccess=finish;taskReq.onsuccess=finish;
    tx.oncomplete=()=>{db.close();resolve();};
    tx.onerror=()=>{db.close();reject(tx.error);};
    tx.onabort=()=>{db.close();reject(tx.error||new Error("تم إلغاء حذف الفكرة"));};
  });
}
export const listProjects=()=>run("projects","readonly",s=>s.getAll());
export const saveProject=x=>run("projects","readwrite",s=>s.put(x));
export const removeProject=id=>run("projects","readwrite",s=>s.delete(id));
export const listTasks=()=>run("tasks","readonly",s=>s.getAll());
export const saveTask=x=>run("tasks","readwrite",s=>s.put(x));
export const removeTask=id=>run("tasks","readwrite",s=>s.delete(id));
export const getMeta=async key=>(await run("meta","readonly",s=>s.get(key)))?.value??null;
export const setMeta=(key,value)=>run("meta","readwrite",s=>s.put({key,value}));
export async function mergeImportedData(data){const db=await openDB();return new Promise((resolve,reject)=>{const names=["ideas","projects","tasks"],tx=db.transaction(names,"readwrite"),counts={};for(const name of names){const store=tx.objectStore(name);counts[name]={added:0,skipped:0};for(const item of data[name]||[]){const req=store.get(item.id);req.onsuccess=()=>{if(req.result)counts[name].skipped++;else{store.add(item);counts[name].added++;}};}}tx.oncomplete=()=>{db.close();resolve(counts);};tx.onerror=()=>{db.close();reject(tx.error);};tx.onabort=()=>{db.close();reject(tx.error||new Error("تم إلغاء الاستيراد"));};});}
