// Offsets are in seconds from now. The forecast never starts timers or marks
// work complete. Numbered steps remain local to the dish, even during a wait.
const MealSchedule = (() => {
  const untimed=300;
  function spent(work,now) {
    return work.elapsed+(work.start===null?0:Math.max(0,now-work.start));
  }
  function estimate(dish,index,now) {
    const step=dish.steps[index-1];
    if(dish.plan?.[index-1]?.timing==="advance-wait") return 0;
    const seconds=Forms.stepDurationSeconds(step);
    if(!seconds) {
      const elapsed=dish.work?.index===index?spent(dish.work,now):0;
      const budget=step.stage==="finish"?120:untimed;
      return Math.max(0,budget-Math.floor(elapsed/1000));
    }
    const timer=dish.timers.get(index);
    const current=timer?Math.ceil(CookSession.secondsLeft(timer,now)):seconds;
    return current+seconds*(CookSession.batch(dish,index).left-1);
  }

  function jobs(dish,now) {
    const queue=[];
    const done=new Set(dish.completed);
    const covered=new Map();
    const planned=dish.plan;
    for(let index=1;index<=dish.steps.length;index++) {
      if(done.has(index)||(!planned&&index<dish.index&&!dish.timers.has(index))) continue;
      const timer=dish.timers.get(index);
      const working=dish.work?.index===index&&dish.work.start!==null;
      const duration=estimate(dish,index,now)-(covered.get(index)||0);
      const entry=planned?.[index-1];
      const wait=CookSession.isWait(dish,index)&&CookSession.batch(dish,index).left===1;
      const job={dish,index,duration,working,wait,resuming:covered.has(index),parallel:[],busy:wait?0:duration,
        running:timer?.startedAt!=null,due:!!timer?.finished,paused:!!timer?.paused};
      // Reserve the cook's time for the recipe's own eligible Meanwhile work.
      // Only remove it from written order if there is actually room for it.
      if(wait&&planned&&!timer?.declined) {
        if(dish.deferred&&dish.early?.wait===index&&CookSession.prepWindow(dish.deferred.length)<=duration) {
          job.busy=dish.deferred.length*untimed;
        }
        for(const side of planned) {
          const n=side.index+1;
          if(side.meanwhile?.step_id!==entry.id||done.has(n)||
             !side.after.every(id=>done.has(dish.stepIndexes.get(id)))) continue;
          const cost=estimate(dish,n,now);
          const repeats=CookSession.batch(dish,n).left-1;
          const minimum=side.meanwhile.minimum_seconds+Forms.stepDurationSeconds(side.step)*repeats;
          const started=dish.overlap?.side===n;
          const room=duration-job.busy;
          if(room<=0||(!started&&minimum>room)) continue;
          // Linked prep can spill past the timer check. Count only the
          // uncovered portion later, even after the first timer tick.
          if(cost>room) {
            if(side.step.stage!=="prep"||Forms.stepDurationSeconds(side.step)) continue;
            covered.set(n,room);
          } else done.add(n);
          job.parallel.push(n);
          job.busy+=Math.min(cost,room);
        }
      }
      queue.push(job);
      done.add(index);
    }
    return queue;
  }

  function plan(meal,now=Date.now()) {
    const tracks=meal.dishes.filter(dish=>!dish.finished).map(dish=>{
      const queue=jobs(dish,now);
      const remaining=queue.reduce((sum,job)=>sum+job.duration,0);
      const previous=queue[0]?.index-1;
      const check=(dish.plan?dish.completed.has(previous):previous>0)&&CookSession.isWait(dish,previous);
      // Look ahead through setup to the next passive interval. Work that
      // unlocks a long timer can run before a longer all-active sequence.
      let waitAhead=0;
      for(let i=queue.length-1;i>=0;i--) {
        const job=queue[i];
        if(job.wait) waitAhead=Math.max(0,job.duration-job.busy);
        job.waitAhead=waitAhead;
      }
      return {dish,queue,remaining,ready:0,waiting:check,position:0};
    });
    let cursor=0;
    const order=[];
    function place(track,start) {
      const job=track.queue[track.position++];
      job.start=start;
      job.end=start+job.duration;
      job.afterWait=track.waiting;
      track.ready=job.end;
      track.waiting=job.wait;
      track.remaining-=job.duration;
      cursor=Math.max(cursor,start+job.busy);
      order.push(job);
    }
    // Timers already underway have fixed starts. A monitored timer occupies
    // the cook, while a hands-off countdown frees time until the next check.
    for(const track of tracks) {
      const head=track.queue[0];
      if(head?.running||head?.due||head?.working) place(track,0);
    }
    while(true) {
      const pending=tracks.filter(t=>t.position<t.queue.length);
      if(!pending.length) break;
      const deadline=Math.min(...tracks.filter(t=>t.waiting&&t.ready>cursor).map(t=>t.ready));
      const available=pending.filter(t=>t.ready<=cursor);
      const candidates=available.filter(t=>cursor+t.queue[t.position].busy<=deadline);
      // A timer check can interrupt untimed prep. If no whole step fits,
      // use the gap and resume the remaining work after the check.
      if(!candidates.length&&deadline-cursor>=60) {
        for(const track of available) {
          const job=track.queue[track.position];
          const step=job.dish.steps[job.index-1];
          if(step.stage==="prep"&&!Forms.stepDurationSeconds(step)) candidates.push(track);
        }
      }
      if(!candidates.length) {
        cursor=Math.min(deadline,...pending.filter(t=>t.ready>cursor).map(t=>t.ready));
        continue;
      }
      // Protect immediate checks. Start long waits while other work can
      // still use them, including when another timer is already running.
      const priority=track=>track.remaining+track.queue[track.position].waitAhead;
      candidates.sort((a,b)=>Number(b.waiting)-Number(a.waiting)||priority(b)-priority(a)||
        Number(b.queue[b.position].wait)-Number(a.queue[a.position].wait));
      const chosen=candidates[0];
      const job=chosen.queue[chosen.position];
      // Keep hands-on tasks in their assigned window when aligning finishes.
      if(job.busy) job.deadline=Math.max(cursor+job.busy,deadline-60);
      // Once another dish is underway, keep the whole fitting sequence
      // together, including steps that launch a second countdown. Only
      // hold its final Finish step for serving.
      if(Number.isFinite(deadline)) {
        const step=job.dish.steps[job.index-1];
        const last=chosen.position===chosen.queue.length-1;
        const continuing=chosen.position>0||job.index>1;
        job.useWindow=continuing?!(last&&step.stage==="finish"):
          !job.wait&&step.stage!=="finish"&&(!last||step.stage==="prep"||job.duration<=60);
      }
      place(chosen,cursor);
    }

    // Shift spare time ahead of short dishes. For example a 10-minute side
    // during a 30-minute bake should start near the end of the bake.
    const finish=Math.max(0,...tracks.map(t=>t.ready));
    const latest=new Map();
    let freeUntil=finish;
    for(let i=order.length-1;i>=0;i--) {
      const job=order[i];
      const previous=order[i-1];
      // Move an unstarted wait and its immediate check together when possible.
      const movableCheck=job.afterWait&&previous?.dish===job.dish&&previous.wait&&
        !previous.useWindow&&!previous.running&&!previous.paused&&!previous.afterWait&&!previous.due&&!previous.busy;
      if(!job.useWindow&&!job.running&&!job.due&&!job.paused&&!job.working&&(!job.afterWait||movableCheck)) {
        const limit=latest.get(job.dish)??finish;
        const start=Math.min(limit-job.duration,Math.min(freeUntil,job.deadline??finish)-job.busy);
        if(start>job.start) {
          job.start=start;
          job.end=start+job.duration;
        }
      }
      latest.set(job.dish,job.start);
      freeUntil=Math.min(freeUntil,job.start);
    }
    const rows=tracks.map(({dish,queue})=>({dish,start:queue[0]?.start??0,end:queue.at(-1)?.end??0,queue}));
    // A timer can also belong to a Meanwhile step or a step opened for review.
    let due;
    for(const dish of meal.dishes) {
      if(dish.finished) continue;
      const entry=[...dish.timers].find(([,timer])=>timer.finished);
      if(entry) {
        due={dish,index:entry[0],start:0,due:true};
        break;
      }
    }
    const occupied=order.find(job=>job.running&&!job.wait||job.working);
    const local=order.find(job=>job.running&&job.wait&&job.busy>0);
    const next=order.find(job=>!job.running&&!job.due);
    const check=order.filter(job=>job.running&&job.wait).sort((a,b)=>a.end-b.end)[0];
    const focus=due||occupied||local||(check&&(!next||next.start>0)?check:next);
    return {finish,rows,order,focus,check,next};
  }
  return {plan,spent};
})();
