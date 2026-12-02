import {scrypt} from 'node:crypto';

export function derivePassword(password:string,salt:string):Promise<Buffer>{
  return new Promise((resolve,reject)=>{
    scrypt(password,salt,64,{N:32768,maxmem:64*1024*1024},(error,derived)=>{
      if(error)reject(error);else resolve(derived);
    });
  });
}

export class LoginLimiter {
  private windows = new Map<string,{count:number,until:number,level:number}>();
  reserve(address:string,now=Date.now()){
    const old=this.windows.get(address);
    if(old&&old.until>now&&old.count>=5)return false;
    const open=Boolean(old&&old.until>now);
    const count=open?old!.count+1:1;
    const level=count===5?Math.min((old?.level||0)+1,8):old?.level||0;
    const until=count===5?now+60_000*2**(level-1):open?old!.until:now+60_000;
    this.windows.set(address,{count,until,level});
    return true;
  }
  clear(address:string){this.windows.delete(address)}
  prune(now=Date.now()){
    for(const [address,entry] of this.windows)if(entry.until+86_400_000<now)this.windows.delete(address);
  }
}
