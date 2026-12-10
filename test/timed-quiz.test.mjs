import {test} from 'node:test';
import assert from 'node:assert/strict';
import {RoomState} from '../backend/core.mjs';
import {configureTimedQuestion} from '../backend/timed-quiz.mjs';
const check=(ok,_status,msg)=>{if(!ok)throw Error(msg)};
function fixture(){
 const db=new Map(), armed=[];let now=100000;
 const storage={get:k=>structuredClone(db.get(k)),put:o=>Object.entries(o).forEach(([k,v])=>db.set(k,structuredClone(v))),delete:k=>db.delete(k),list:({prefix})=>new Map([...db].filter(([k])=>k.startsWith(prefix)))};
 const make=()=>new RoomState(storage,()=>{},()=>now,()=>[],async time=>armed.push(time));
 let room=make();return {call:(a,b)=>room.perform(a,b),set:v=>{now=v},restart:()=>{room=make()},armed};
}
async function scenario(q){
 const x=fixture();q.id=crypto.randomUUID();await x.call('create',{title:'Quiz test',code:'TEST2345',creationId:crypto.randomUUID(),rememberMinutes:5,questions:[q],anonymousAnswers:true,showFastestNames:true});
 const people=[];for(const name of ['A','B','C','D'])people.push(await x.call('join',{name}));
 const start=await x.call('command',{operation:'start',questionId:q.id});const ids={roundId:start.round.id,questionId:q.id};
 return {...x,people, ids,ans:(n,v,id=crypto.randomUUID())=>x.call(q.type==='poll'?'vote':'chat',{...ids,token:people[n].token,...(q.type==='poll'?{choice:v}:{text:v,id})}),cmd:(operation,extra={})=>x.call('command',{...ids,operation,...extra})};
}
test('clock cutoff, two simultaneous answers, correct-only ranking, retries and reload',async()=>{
 const x=await scenario({type:'poll',options:['yes','no'],prompt:'Q',correctChoice:0,awardMode:'fastest'});
 assert.deepEqual(x.armed,[130000]);x.set(103000);await x.ans(0,1);
 x.set(105000);await Promise.all([x.ans(1,0),x.ans(2,0)]);await x.ans(1,0);
 assert.equal((await x.call('view')).contest.ranking,undefined);
 assert.deepEqual((await x.call('view')).fastestNames,[]);x.set(130000);await assert.rejects(x.ans(3,0),/마감/);
 const v=await x.call('view');assert.equal(v.stage,'results');assert.deepEqual(v.contest.ranking.map(e=>[e.name,e.elapsedMs]),[['B',5000],['C',5000]]);
 await x.ans(1,0);await assert.rejects(x.ans(0,0));x.restart();assert.deepEqual((await x.call('view')).contest,v.contest);
});
test('manual draw excludes the previous identity, duplicates are idempotent, empty set persists',async()=>{
 const x=await scenario({type:'chat',prompt:'Q',options:[],awardMode:'draw',acceptedAnswers:[]});
 x.set(105000);const id=crypto.randomUUID();await x.ans(0,'manual',id);await x.ans(0,'manual',id);await assert.rejects(x.ans(0,'another'),/한 번/);
 await x.ans(1,'answer');x.set(130000);await x.call('timer');let c=(await x.call('view')).contest;
 assert(c.candidate);const first=c.candidate.name;const g=c.generation;await x.cmd('redraw',{generation:g});await assert.rejects(x.cmd('redraw',{generation:g}));x.restart();c=(await x.call('view')).contest;
 assert.notEqual(c.candidate.name,first);assert.equal(c.excludedCount,1);await x.cmd('redraw',{generation:c.generation});c=(await x.call('view')).contest;assert.equal(c.candidate,null);assert.equal(c.excludedCount,2);
});
test('accepted answers filter wrong entries, confirm freezes the nomination and open cannot restart a closed timer',async()=>{
 const x=await scenario({type:'chat',prompt:'Q',options:[],awardMode:'draw',acceptedAnswers:['VCI','vascular continuity index']});
 await x.ans(0,'wrong');await x.ans(1,' v.c.i. ');x.set(130010);await x.call('timer');const c=(await x.call('view')).contest;assert.equal(c.candidate.name,'B');await x.cmd('acceptdraw',{generation:c.generation});assert((await x.call('view')).contest.confirmed);await assert.rejects(x.cmd('redraw',{generation:c.generation+1}));await x.cmd('open');assert.equal((await x.call('view')).contest.phase,'done');
});
test('invalid settings and empty fastest question',async()=>{
 assert.throws(()=>configureTimedQuestion({type:'poll',correctChoice:null},{awardMode:'draw'},check));
 const x=await scenario({type:'chat',options:[],prompt:'Q',awardMode:'fastest',acceptedAnswers:[]});x.set(130000);await x.call('timer');assert.deepEqual((await x.call('view')).contest.ranking,[]);
});

test('a minus sign or decimal inside a numeric answer stays meaningful',async()=>{
 const x=await scenario({type:'chat',options:[],prompt:'How many?',awardMode:'fastest',acceptedAnswers:['4']});
 await x.ans(0,'-4');await x.ans(1,'.4');await x.ans(2,'４.');await x.ans(3,'–4');
 x.set(130001);await x.call('timer');
 assert.deepEqual((await x.call('view')).contest.ranking.map(r=>r.name),['C']);
});

test('fastest mode displays three podium places even when four correct answers arrive',async()=>{
 const x=await scenario({type:'poll',options:['yes','no'],prompt:'Q',correctChoice:0,awardMode:'fastest'});
 for(const [i,time] of [[1,100300],[3,100800],[0,101200],[2,101500]]){
   x.set(time);await x.ans(i,0);
 }
 x.set(130000);await x.call('timer');
 const podium=(await x.call('view')).contest.ranking;
 assert.deepEqual(podium.map(r=>[r.name,r.answer,r.elapsedMs]),[['B','yes',300],['D','yes',800],['A','yes',1200]]);
});

