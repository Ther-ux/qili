// Transaction adapter test double. Real cross-tab IndexedDB serialization is
// additionally checked through the browser UI; this fake tests our callbacks,
// one-time migration, atomic per-record updates and rejected transaction paths.
export function memoryFactory(){
  const stores=new Map();let tail=Promise.resolve(),created=false,failWrite=false;
  const database={
    createObjectStore(name){stores.set(name,new Map());},close(){},
    transaction(names,mode){
      let start,aborted=false;const gate=new Promise(resolve=>{start=resolve;});
      const previous=tail;tail=previous.then(()=>gate);
      const queue=[],tx={error:null,abort(){aborted=true;tx.error=new Error('aborted');}};
      const access=(name,operation,key,value)=>{
        const request={};queue.push(()=>{
          const store=stores.get(name);
          if(operation==='get')request.result=structuredClone(store.get(key));
          if(operation==='delete')store.delete(key);
          if(operation==='getAll')request.result=[...store.values()].map(v=>structuredClone(v));
          if(operation==='add'&&store.has(key))throw new Error('duplicate key');
          if(operation==='put'||operation==='add'){if(failWrite){failWrite=false;throw new Error('test-write-failed');}store.set(key,structuredClone(value));}
          request.onsuccess?.();
        });return request;
      };
      tx.objectStore=name=>({delete:key=>access(name,'delete',key),get:key=>access(name,'get',key),getAll:()=>access(name,'getAll'),put:value=>access(name,'put',value.id??value.key,value),add:value=>access(name,'add',value.id,value)});
      previous.then(()=>{
        const backup=new Map([...stores].map(([name,records])=>[name,new Map(records)]));
        try{while(queue.length&&!aborted)queue.shift()();}catch(error){aborted=true;tx.error=error;}
        if(aborted){for(const[name,records]of backup)stores.set(name,records);tx.onabort?.();}else tx.oncomplete?.();
        start();
      });
      return tx;
    }
  };
  return{failNextWrite(){failWrite=true;},open(){const request={};queueMicrotask(()=>{request.result=database;if(!created){created=true;request.onupgradeneeded?.();}request.onsuccess?.();});return request;}};
}
