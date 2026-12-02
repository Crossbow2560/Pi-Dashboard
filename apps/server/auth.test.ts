import {expect,it} from 'vitest';
import {derivePassword,LoginLimiter} from './auth';
it('derives a repeatable 64-byte verifier specific to the installation salt',async()=>{
 const a=await derivePassword('test passphrase','salt-a');
 expect(a.length).toBe(64);
 expect(a.equals(await derivePassword('test passphrase','salt-a'))).toBe(true);
 expect(a.equals(await derivePassword('test passphrase','salt-b'))).toBe(false);
});
it('reserves attempts before hashing and increases the lockout after a repeated burst',()=>{
 const l=new LoginLimiter();
 for(let n=0;n<5;n++)expect(l.reserve('one',0)).toBe(true);
 expect(l.reserve('one',1)).toBe(false);expect(l.reserve('two',1)).toBe(true);
 for(let n=0;n<5;n++)expect(l.reserve('one',60000)).toBe(true);
 expect(l.reserve('one',179999)).toBe(false);
 l.clear('one');expect(l.reserve('one',60001)).toBe(true);
});
