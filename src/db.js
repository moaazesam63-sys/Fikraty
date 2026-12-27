const DB_NAME="fikraty-local", VERSION=2, STORE="ideas", META="meta";
function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,VERSION);req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains(STORE)){const s=db.createObjectStore(STORE,{keyPath:"id"});s.createIndex("updatedAt","updatedAt");s.createIndex("favorite","favorite");}if(!db.objectStoreNames.contains(META))db.createObjectStore(META,{keyPath:"key"});};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
async function run(storeName,mode,fn){const db=await openDB();return new Promise((resolve,reject)=>{const tx=db.transaction(storeName,mode);let req;try{req=fn(tx.objectStore(storeName));}catch(e){db.close();reject(e);return;}tx.oncomplete=()=>{resolve(req?.result);db.close();};tx.onerror=()=>{reject(tx.error);db.close();};tx.onabort=()=>{reject(tx.error||new Error("تم إلغاء العملية"));db.close();};});}
export const listIdeas=()=>run(STORE,"readonly",s=>s.getAll());
export const saveIdea=item=>run(STORE,"readwrite",s=>s.put(item));
export const removeIdea=id=>run(STORE,"readwrite",s=>s.delete(id));
export const getMeta=async key=>(await run(META,"readonly",s=>s.get(key)))?.value??null;
export const setMeta=(key,value)=>run(META,"readwrite",s=>s.put({key,value}));
export async function mergeImportedIdeas(items){
 const db=await openDB();
 return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,"readwrite"),store=tx.objectStore(STORE);let added=0,skipped=0;
  for(const item of items){const req=store.get(item.id);req.onsuccess=()=>{if(req.result){skipped++;return;}store.add(item);added++;};}
  tx.oncomplete=()=>{db.close();resolve({added,skipped});};tx.onerror=()=>{db.close();reject(tx.error);};tx.onabort=()=>{db.close();reject(tx.error||new Error("تم إلغاء الاستيراد"));};
 });
}
