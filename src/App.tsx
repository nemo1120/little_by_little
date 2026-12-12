import { useEffect, useMemo, useState } from 'react'
import { Activity as ActivityIcon, Archive, ArrowDownRight, ArrowUpRight, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Clock3, Flower2, Github, HeartPulse, History, Home, Leaf, ListChecks, Menu, MoreHorizontal, Pause, Play, Plus, Search, Settings, Sprout, StickyNote, Timer as TimerIcon, Trash2, X } from 'lucide-react'
import { db, makeId, localDate, type Habit, type DayRecord, type Activity, type Timer, type GoalType } from './db'
import { enablePushes, getSyncStatus, isConfigured, noteDeletion, pullLatest, runSync, schedulePush, setDataListener, subscribeSyncStatus, bootstrapSync, type SyncStatus } from './githubSync'
import SyncModal from './SyncModal'

const palette = ['#789b82','#83a9b8','#c79b78','#a18eb7','#d58e83','#b6a15f']
const weekdays = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun']
const today = localDate()
const startOfWeek = (date: Date) => { const d = new Date(date); d.setHours(0,0,0,0); d.setDate(d.getDate() - ((d.getDay()+6)%7)); return d }
const dateKey = (d: Date) => localDate(d)
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate()+n); return x }
const shiftDateKey = (date: string, days: number) => localDate(addDays(new Date(`${date}T12:00:00`), days))
const weekOffsetFor = (date: string) => {
  const targetWeek = startOfWeek(new Date(`${date}T12:00:00`))
  const thisWeek = startOfWeek(new Date())
  return Math.round((targetWeek.getTime() - thisWeek.getTime()) / 86400000 / 7)
}
const fmtMinutes = (seconds: number) => { const m = Math.floor(seconds/60); const s = seconds%60; return s ? `${m}m ${s}s` : `${m} min` }
const legendTones = [{fill:0,depth:0},{fill:34,depth:0},{fill:58,depth:0},{fill:100,depth:0},{fill:100,depth:46}]

const dayBaseline = (habit: Habit) => {
  if (habit.type === 'daily_check') return 1
  if (habit.type === 'daily_quantity') return Math.max(habit.target, 1)
  if (habit.type === 'weekly_quantity') return Math.max(habit.target / 7, 1)
  return Math.max(habit.durationTarget || 1, 1)
}
const readPercent = (record?: DayRecord) => {
  const value = record?.percent
  if (typeof value !== 'number' || value <= 0) return 0
  return value > 1 ? Math.min(100, value) : value * 100
}
const minutesOf = (items: Activity[]) => items.reduce((sum, item) => sum + item.seconds, 0) / 60
const amountRatio = (habit: Habit, amount: number) => {
  if (amount <= 0) return 0
  if (habit.unit === '%') return amount > 1 ? amount / 100 : amount
  if (habit.type === 'daily_quantity' || habit.type === 'daily_check') return amount / Math.max(habit.target, 1)
  if (habit.type === 'weekly_quantity') return amount / dayBaseline(habit)
  return amount / Math.max(habit.durationTarget || 1, 1)
}
const completionRatio = (habit: Habit, record: DayRecord | undefined, dayActivities: Activity[]) => {
  if (record?.sick) return -1
  if (habit.type === 'daily_check') return readPercent(record) >= 100 || (record?.amount ?? 0) >= 1 ? 1 : 0
  const fromTime = dayActivities.length ? minutesOf(dayActivities) / dayBaseline(habit) : 0
  const fromAmount = amountRatio(habit, record?.amount ?? 0)
  const fromPercent = readPercent(record) / 100
  return Math.max(fromTime, fromAmount, fromPercent)
}
const isScheduledType = (habit: Habit) => habit.type === 'scheduled_frequency' || habit.type === 'daily_check'
const toneFromRatio = (ratio: number) => {
  if (ratio <= 0) return { fill: 0, depth: 0 }
  const fill = Math.round(Math.min(1, Math.log2(1 + ratio) / Math.log2(5)) * 100)
  const depth = ratio <= 1.6 ? 0 : Math.round(Math.min(1, (ratio - 1.6) / 3.4) * 52)
  return { fill: Math.max(fill, 16), depth }
}
const formatEffort = (habit: Habit, amount: number, ratio: number) => {
  const timed = habit.unit === 'minutes' || habit.unit === 'hours' || habit.type === 'weekly_frequency' || (habit.durationTarget ?? 0) > 0
  if (timed && amount > 0) {
    const rounded = Math.round(amount)
    if (rounded >= 60) {
      const hours = Math.floor(rounded / 60)
      const minutes = rounded % 60
      return minutes ? `${hours} hr ${minutes} min` : `${hours} hr`
    }
    return `${rounded} min`
  }
  if (habit.unit === '%') return `${Math.round(amount || ratio * 100)}%`
  if (amount > 0) return `${Math.round(amount)} ${habit.unit}`
  return `${Math.round(ratio * 100)}% of today's goal`
}

const seedHabits: Habit[] = [
  {id:'demo-workout',name:'Move your body',type:'weekly_frequency',target:5,unit:'sessions',days:[0,1,2,3,4,5,6],durationTarget:30,flexible:true,activities:['Walk','Strength training','Yoga','Run','Cycling'],color:palette[0]},
  {id:'demo-practice',name:'Cello practice',type:'weekly_quantity',target:180,unit:'minutes',days:[0,1,2,3,4,5,6],durationTarget:0,flexible:false,activities:[],color:palette[1]},
  {id:'demo-focus',name:'Productive morning block',type:'scheduled_frequency',target:5,unit:'days',days:[0,1,2,3,4],durationTarget:30,flexible:true,activities:['Answer emails','Side project','Reading','Personal development'],color:palette[2]},
  {id:'demo-read',name:'Read',type:'daily_quantity',target:20,unit:'minutes',days:[0,1,2,3,4,5,6],flexible:false,activities:[],color:palette[3]},
  {id:'demo-home',name:'Apartment reset',type:'daily_quantity',target:100,unit:'%',days:[5],flexible:false,activities:[],color:palette[4]},
]

function App() {
  const [habits,setHabits] = useState<Habit[]>([])
  const [records,setRecords] = useState<DayRecord[]>([])
  const [activities,setActivities] = useState<Activity[]>([])
  const [timers,setTimers] = useState<Timer[]>([])
  const [page,setPage] = useState('Overview')
  const [selectedDate,setSelectedDate] = useState(today)
  const [weekOffset,setWeekOffset] = useState(0)
  const [showCreate,setShowCreate] = useState(false)
  const [editing,setEditing] = useState<Habit|null>(null)
  const [entryHabit,setEntryHabit] = useState<Habit|null>(null)
  const [dark,setDark] = useState(false)
  const [search,setSearch] = useState('')
  const [tick,setTick] = useState(Date.now())
  const [mobileMenu,setMobileMenu] = useState(false)
  const [focusWeek,setFocusWeek] = useState(false)
  const [showSync,setShowSync] = useState(false)
  const [syncStatus,setSyncStatus] = useState<SyncStatus>(getSyncStatus())

  const loadFromDb = async () => {
    setHabits(await db.habits.toArray())
    setRecords(await db.records.toArray())
    setActivities(await db.activities.toArray())
    setTimers(await db.timers.toArray())
  }
  const afterMutation = async () => { await loadFromDb(); schedulePush() }
  useEffect(() => {
    setDataListener(() => { void loadFromDb() })
    return subscribeSyncStatus(setSyncStatus)
  }, [])
  useEffect(() => {
    let active = true
    void (async () => {
      await loadFromDb()
      if (isConfigured()) {
        try { await runSync(() => bootstrapSync()) } catch { /* the sync status already explains the failure */ }
      }
      if (active && !(await db.habits.count())) {
        await db.habits.bulkAdd(seedHabits)
        await loadFromDb()
      }
      if (!active) return
      enablePushes()
      if (isConfigured()) schedulePush()
    })()
    const syncIfVisible = () => { if (document.visibilityState === 'visible') void pullLatest() }
    document.addEventListener('visibilitychange', syncIfVisible)
    const interval = window.setInterval(syncIfVisible, 20000)
    return () => { active = false; document.removeEventListener('visibilitychange', syncIfVisible); window.clearInterval(interval) }
  }, [])
  useEffect(()=>{ const id=setInterval(()=>setTick(Date.now()),1000); return ()=>clearInterval(id) },[])
  useEffect(()=>{
    if (page!=='Overview' || !focusWeek) return
    document.querySelector('.week-panel')?.scrollIntoView({behavior:'smooth', block:'start'})
    setFocusWeek(false)
  },[page,focusWeek])
  const showDay = (date: string) => { setWeekOffset(weekOffsetFor(date)); setSelectedDate(date); setPage('Overview'); setFocusWeek(true) }
  const shiftWeek = (delta: number) => { setWeekOffset(v=>v+delta); setSelectedDate(current=>shiftDateKey(current, delta*7)) }
  const goToday = () => { setWeekOffset(0); setSelectedDate(today) }
  const selectedIsToday = selectedDate===today
  const selectedWeekday = (new Date(`${selectedDate}T12:00:00`).getDay()+6)%7
  const dayNoun = selectedIsToday ? 'today' : 'that day'
  const dayHeading = selectedIsToday ? "Today's little steps" : `${new Date(`${selectedDate}T12:00:00`).toLocaleDateString('en-US',{weekday:'long'})}'s little steps`
  const activeHabits = habits.filter(h=>!h.archived)
  const weekStart = useMemo(()=>{const d=startOfWeek(new Date()); d.setDate(d.getDate()+weekOffset*7); return d},[weekOffset])
  const weekDates = Array.from({length:7},(_,i)=>dateKey(addDays(weekStart,i)))
  const getRecord = (habitId:string,date:string) => records.find(r=>r.habitId===habitId&&r.date===date)
  const getActivities = (habitId:string,date:string) => activities.filter(a=>a.habitId===habitId&&a.date===date)
  const getAmount = (habit:Habit,date:string) => {
    const rec=getRecord(habit.id,date)
    const acts=getActivities(habit.id,date)
    if (acts.length) return minutesOf(acts)
    if ((rec?.amount ?? 0) > 0) return rec?.amount ?? 0
    const percent = readPercent(rec)
    if (percent > 0) return dayBaseline(habit) * (percent / 100)
    return 0
  }
  const dailyPercent = (habit:Habit,date:string) => {
    const ratio = completionRatio(habit, getRecord(habit.id,date), getActivities(habit.id,date))
    return ratio < 0 ? -1 : Math.min(1, ratio)
  }
  const effortTone = (habit: Habit, date: string) => {
    const acts = getActivities(habit.id, date)
    const amount = acts.length ? minutesOf(acts) : getAmount(habit, date)
    const ratio = completionRatio(habit, getRecord(habit.id, date), acts)
    if (ratio < 0) return { fill: 0, depth: 0, ratio, amount }
    return { ...toneFromRatio(ratio), ratio, amount }
  }
  const weeklyProgress = (habit:Habit) => {
    const dates=weekDates.filter((d,i)=>isScheduledType(habit)?habit.days.includes(i):true)
    const eligible=dates.filter(d=>!getRecord(habit.id,d)?.sick)
    if (!eligible.length) return {score:0,done:0,target:0}
    if (habit.type==='weekly_frequency') {
      const done=eligible.reduce((s,d)=>s+dailyPercent(habit,d),0)
      const sick=dates.length-eligible.length
      const target=Math.max(0,Math.floor(habit.target*(eligible.length/dates.length)))
      return {score:Math.min(1,done/Math.max(target,1)),done,target}
    }
    if (habit.type==='weekly_quantity') {
      const done=eligible.reduce((s,d)=>s+getAmount(habit,d),0)
      const target=habit.target*(eligible.length/dates.length)
      return {score:Math.min(1,done/Math.max(target,1)),done,target}
    }
    const done=eligible.reduce((s,d)=>s+dailyPercent(habit,d),0)
    return {score:done/eligible.length,done,target:eligible.length}
  }
  const overall = activeHabits.length ? activeHabits.reduce((s,h)=>s+weeklyProgress(h).score,0)/activeHabits.length : 0
  const runningTimer = timers.find(t=>!t.pausedAt)
  const elapsed = (timer:Timer) => timer.elapsedBeforePause + (timer.pausedAt ? 0 : Math.floor((tick-timer.startedAt)/1000))

  const saveRecord = async (habitId:string,date:string,patch:Partial<DayRecord>) => {
    const old=getRecord(habitId,date)
    const next={...(old||{id:makeId(),habitId,date}),...patch,updatedAt:Date.now()}
    await db.records.put(next); await afterMutation()
  }
  const addActivity = async (habitId:string,date:string,name:string,minutes:number) => {
    await db.activities.add({id:makeId(),habitId,date,name,seconds:Math.max(0,Math.round(minutes*60)),updatedAt:Date.now()})
    await afterMutation()
  }
  const startTimer = async (habit:Habit,name:string) => {
    if (timers.length) return
    await db.timers.add({id:makeId(),habitId:habit.id,date:selectedDate,name,startedAt:Date.now(),elapsedBeforePause:0})
    await loadFromDb()
  }
  const pauseTimer = async (timer:Timer) => {
    await db.timers.update(timer.id,{pausedAt:Date.now(),elapsedBeforePause:elapsed(timer)})
    await loadFromDb()
  }
  const resumeTimer = async (timer:Timer) => { await db.timers.update(timer.id,{startedAt:Date.now(),pausedAt:undefined}); await loadFromDb() }
  const finishTimer = async (timer:Timer) => {
    const seconds=elapsed(timer)
    await db.activities.add({id:makeId(),habitId:timer.habitId,date:timer.date,name:timer.name,seconds,updatedAt:Date.now()})
    await db.timers.delete(timer.id); await afterMutation()
  }
  const discardTimer = async (timer:Timer) => { await db.timers.delete(timer.id); await loadFromDb() }
  const saveHabit = async (habit:Habit) => { await db.habits.put({...habit,updatedAt:Date.now()}); await afterMutation(); setShowCreate(false); setEditing(null) }
  const archiveHabit = async (habit:Habit) => { await db.habits.put({...habit,archived:true,updatedAt:Date.now()}); await afterMutation(); setEditing(null) }
  const toggleSick = async (habit:Habit,date:string) => { const r=getRecord(habit.id,date); await saveRecord(habit.id,date,{sick:!r?.sick,amount:0,percent:0}) }
  const exportData = async () => { const data={habits:await db.habits.toArray(),records:await db.records.toArray(),activities:await db.activities.toArray()}; const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}); const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download='little-by-little-backup.json'; a.click(); URL.revokeObjectURL(url) }

  const navItems=[{name:'Overview',icon:Home},{name:'History',icon:History},{name:'My habits',icon:ListChecks},{name:'Insights',icon:ActivityIcon}]
  return <div className={dark?'app dark':'app'}>
    <aside className={`sidebar ${mobileMenu?'open':''}`}>
      <div className="brand"><div className="brand-mark"><Sprout size={21}/></div><div><div className="brand-name">little by little</div><div className="brand-sub">a habit garden</div></div><button className="mobile-close icon-btn" onClick={()=>setMobileMenu(false)}><X size={18}/></button></div>
      <div className="nav-label">YOUR SPACE</div>
      <nav>{navItems.map(n=><button key={n.name} className={`nav-item ${page===n.name?'active':''}`} onClick={()=>{setPage(n.name);setMobileMenu(false)}}><n.icon size={18}/><span>{n.name}</span></button>)}</nav>
      <div className="sidebar-bottom"><div className="sidebar-note"><Flower2 size={18}/><p>Small steps add up.<br/><span>Keep growing at your pace.</span></p></div><button className="nav-item" onClick={()=>setDark(!dark)}><Settings size={18}/><span>{dark?'Light appearance':'Appearance'}</span></button><button className="nav-item" onClick={()=>{setShowSync(true);setMobileMenu(false)}} title={syncStatus.message}><Github size={18}/><span>{syncStatus.state==='error'?'Sync issue':'Sync devices'}</span></button><button className="nav-item" onClick={exportData}><Archive size={18}/><span>Export my data</span></button></div>
    </aside>
    {mobileMenu&&<div className="scrim" onClick={()=>setMobileMenu(false)}/>}
    <main className="main">
      <header className="topbar"><button className="mobile-menu icon-btn" onClick={()=>setMobileMenu(true)}><Menu/></button><div className="breadcrumb">My space <span>/</span> <strong>{page}</strong></div><div className="top-actions"><div className="today-pill"><span className="online-dot"/> Your little garden</div><button className="icon-btn" title="Search habits" onClick={()=>setPage('My habits')}><Search size={18}/></button></div></header>
      {runningTimer&&<div className="timer-strip"><div className="pulse-dot"/><div><strong>{runningTimer.name}</strong><span>Timer running · {habits.find(h=>h.id===runningTimer.habitId)?.name}</span></div><strong className="timer-strip-time">{new Date(elapsed(runningTimer)*1000).toISOString().slice(11,19)}</strong><button className="text-button" onClick={()=>setEntryHabit(habits.find(h=>h.id===runningTimer.habitId)||null)}>View timer</button></div>}
      {page==='Overview'&&<>
        <section className="welcome-row"><div><div className="eyebrow">{new Intl.DateTimeFormat('en-US',{weekday:'long',month:'long',day:'numeric'}).format(new Date())}</div><h1>A fresh week, <em>new possibilities.</em></h1><p className="subtitle">A little progress is still progress. Let's see how you're growing.</p></div><div className="flower-art"><span>✿</span><i>✦</i></div></section>
        <section className="summary-grid"><div className="summary-card progress-card"><div className="card-kicker">THIS WEEK <span className="leaf-mini">✿</span></div><div className="summary-number">{Math.round(overall*100)}<small>%</small></div><div className="progress-track"><div style={{width:`${overall*100}%`}}/></div><div className="summary-foot">Your overall progress</div></div><div className="summary-card"><div className="card-kicker">HABITS IN BLOOM</div><div className="summary-number">{activeHabits.length}</div><div className="summary-foot">Things you're nurturing</div><div className="card-decoration">✿</div></div><div className="summary-card"><div className="card-kicker">GOALS REACHED</div><div className="summary-number">{activeHabits.filter(h=>weeklyProgress(h).score>=1).length}</div><div className="summary-foot">This week so far</div><div className="card-decoration small">✧</div></div></section>
        <section className="panel week-panel"><div className="panel-heading"><div><div className="section-kicker">YOUR WEEK AT A GLANCE</div><h2>Weekly rhythm</h2></div><div className="week-controls"><button className="icon-btn subtle" onClick={()=>shiftWeek(-1)}><ChevronLeft size={17}/></button><span>{weekStart.toLocaleDateString('en-US',{month:'short',day:'numeric'})} – {addDays(weekStart,6).toLocaleDateString('en-US',{month:'short',day:'numeric'})}</span><button className="icon-btn subtle" onClick={()=>shiftWeek(1)}><ChevronRight size={17}/></button><button className="today-button" onClick={goToday}>Today</button></div></div>
          <div className="heatmap-wrap"><div className="heatmap-label">HABIT</div><div className="heatmap-days">{weekDates.map((d,i)=><button type="button" key={d} className={`${d===today?'current-day':''} ${d===selectedDate?'selected-day':''}`} onClick={()=>setSelectedDate(d)}><span>{weekdays[i]}</span><small>{new Date(`${d}T12:00:00`).getDate()}</small></button>)}</div>
          {activeHabits.map(h=><div className="heatmap-row" key={h.id}><button className="habit-label" onClick={()=>setEntryHabit(h)}><i style={{background:h.color}}/>{h.name}</button><div className="heatmap-cells">{weekDates.map((d,i)=>{const tone=effortTone(h,d);const sick=tone.ratio<0;const scheduled=isScheduledType(h)?h.days.includes(i):true;const checked=h.type==='daily_check'&&tone.ratio>=1;const detail=sick?'Sick day':!scheduled?'Not scheduled':tone.ratio<=0?'Nothing recorded':h.type==='daily_check'?'Done':formatEffort(h,tone.amount,tone.ratio);return <button key={d} title={`${h.name} · ${d} · ${detail}`} className={`heat-cell ${!scheduled?'unscheduled':''} ${sick?'sick':''} ${d===selectedDate?'today-cell':''}`} style={{'--habit-color':h.color,'--fill':scheduled&&!sick?tone.fill:0,'--depth':scheduled&&!sick?tone.depth:0} as React.CSSProperties} onClick={()=>{setSelectedDate(d);setEntryHabit(h)}}>{sick?<HeartPulse size={13}/>:checked?<Check size={13}/>:null}</button>})}</div></div>)}
          <div className="heatmap-legend"><span>Less</span>{legendTones.map(t=><i key={`${t.fill}-${t.depth}`} style={{'--habit-color':'#668d72','--fill':t.fill,'--depth':t.depth} as React.CSSProperties}/>)}<span>More</span><span className="legend-sick"><i/> Sick day</span></div>
        </div></section>
        <section className="today-section"><div className="panel-heading"><div><div className="section-kicker">ONE DAY AT A TIME</div><h2>{dayHeading}</h2></div><span className="date-caption">{new Date(`${selectedDate}T12:00:00`).toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'})}</span></div><div className="habit-cards">{activeHabits.filter(h=>!isScheduledType(h)||h.days.includes(selectedWeekday)).map(h=>{const p=dailyPercent(h,selectedDate);const amount=getAmount(h,selectedDate);const sick=getRecord(h.id,selectedDate)?.sick;const percentLabel=`${Math.round(Math.max(0,p)*100)}%`;const target=h.durationTarget||h.target;const markDone=()=>saveRecord(h.id,selectedDate,{percent:p>=1?0:100,amount:p>=1?0:1,sick:false});return <div className="habit-card" key={h.id}><div className="habit-card-top"><div className="habit-icon" style={{background:`${h.color}22`,color:h.color}}><Leaf size={18}/></div><button className="icon-btn tiny" onClick={()=>setEntryHabit(h)}><MoreHorizontal size={18}/></button></div><h3>{h.name}</h3><div className="habit-card-meta">{sick?'Rest day marked':h.type==='daily_check'?(p>=1?`Done ${dayNoun}`:`Not done ${dayNoun}`):h.type==='weekly_frequency'?`${weeklyProgress(h).done.toFixed(1)} / ${weeklyProgress(h).target} sessions this week`:h.type==='weekly_quantity'?`${Math.round(weeklyProgress(h).done)} / ${Math.round(weeklyProgress(h).target)} ${h.unit} this week`:h.durationTarget?`${Math.round(amount)} / ${target} min ${dayNoun}`:`${percentLabel} ${dayNoun}`}</div><div className="mini-track"><div style={{width:`${Math.max(0,p)*100}%`,background:h.color}}/></div><div className="habit-card-bottom"><span>{sick?'Sick day':h.type==='daily_check'?(p>=1?'Done':'Not yet'):`${percentLabel} ${dayNoun}`}</span>{h.type==='daily_check'?<button className={`check-button ${p>=1?'done':''}`} onClick={markDone}>{p>=1?<><Check size={14}/> Done</>:'Mark done'}</button>:<button onClick={()=>setEntryHabit(h)}>{p>=1?'View entry':'Track'} <ArrowUpRight size={13}/></button>}</div></div>})}<button className="add-habit-card" onClick={()=>setShowCreate(true)}><span><Plus size={22}/></span><strong>Add a habit</strong><small>Make room for something good</small></button></div></section>
      </>}
      {page==='My habits'&&<section className="page-content"><div className="page-title-row"><div><div className="eyebrow">YOUR PERSONAL GARDEN</div><h1>My <em>habits</em></h1><p className="subtitle">Choose what you'd like to nurture, one day at a time.</p></div><button className="primary-button" onClick={()=>setShowCreate(true)}><Plus size={17}/> New habit</button></div><div className="search-box"><Search size={17}/><input placeholder="Find a habit..." value={search} onChange={e=>setSearch(e.target.value)}/></div><div className="manage-list">{habits.filter(h=>(!h.archived)&&h.name.toLowerCase().includes(search.toLowerCase())).map(h=><div className="manage-card" key={h.id}><div className="habit-icon" style={{background:`${h.color}22`,color:h.color}}><Leaf size={19}/></div><div className="manage-info"><strong>{h.name}</strong><span>{goalDescription(h)}</span></div><div className="manage-progress">{Math.round(weeklyProgress(h).score*100)}%<small>this week</small></div><button className="icon-btn" onClick={()=>setEditing(h)}><Settings size={17}/></button></div>)}</div></section>}
      {page==='History'&&<section className="page-content"><div className="eyebrow">LOOK HOW FAR YOU'VE COME</div><h1>Your growing <em>story.</em></h1><p className="subtitle">A little square for every day you've shown up.</p><HistoryGrid habits={activeHabits} records={records} activities={activities} onSelect={showDay}/></section>}
      {page==='Insights'&&<section className="page-content"><div className="eyebrow">THE BIGGER PICTURE</div><h1>Growing <em>steadily.</em></h1><p className="subtitle">A few gentle reminders of the progress you're making.</p><div className="insight-grid"><div className="summary-card"><div className="card-kicker">AVERAGE WEEKLY PROGRESS</div><div className="summary-number">{Math.round(overall*100)}%</div><div className="summary-foot">Across your active habits</div></div><div className="summary-card"><div className="card-kicker">HABITS IN BLOOM</div><div className="summary-number">{activeHabits.length}</div><div className="summary-foot">Active habits you're nurturing</div></div></div><div className="panel"><h2>Your habits, this week</h2>{activeHabits.map(h=><div className="insight-row" key={h.id}><span>{h.name}</span><div className="mini-track"><div style={{width:`${weeklyProgress(h).score*100}%`,background:h.color}}/></div><strong>{Math.round(weeklyProgress(h).score*100)}%</strong></div>)}</div></section>}
      <footer className="footer-note"><Sprout size={14}/> Growing at your own pace is still growing.</footer>
    </main>
    {showCreate&&<HabitModal onClose={()=>setShowCreate(false)} onSave={saveHabit}/>}
    {editing&&<HabitModal habit={editing} onClose={()=>setEditing(null)} onSave={saveHabit} onArchive={archiveHabit}/>}
    {entryHabit&&<EntryModal habit={entryHabit} date={selectedDate} record={getRecord(entryHabit.id,selectedDate)} activities={getActivities(entryHabit.id,selectedDate)} timer={timers.find(t=>t.habitId===entryHabit.id)} elapsed={timer=>elapsed(timer)} recordedPercent={entryHabit.type==='weekly_frequency'||entryHabit.type==='weekly_quantity'?Math.round(weeklyProgress(entryHabit).score*100):Math.round(Math.max(0,dailyPercent(entryHabit,selectedDate))*100)} onClose={()=>setEntryHabit(null)} onSick={()=>toggleSick(entryHabit,selectedDate)} onSaveAmount={amount=>{const patch:Partial<DayRecord>={amount,sick:false}; if(entryHabit.unit==='%') patch.percent=amount; return saveRecord(entryHabit.id,selectedDate,patch)}} onSavePercent={percent=>{const patch:Partial<DayRecord>={percent,sick:false}; if(entryHabit.type==='daily_check') patch.amount=percent>=100?1:0; return saveRecord(entryHabit.id,selectedDate,patch)}} onAddActivity={(name,minutes)=>addActivity(entryHabit.id,selectedDate,name,minutes)} onStartTimer={name=>startTimer(entryHabit,name)} onPause={pauseTimer} onResume={resumeTimer} onFinish={finishTimer} onDiscard={discardTimer} onDeleteActivity={async id=>{noteDeletion(id);await db.activities.delete(id);await afterMutation()}}/>}
    {showSync&&<SyncModal onClose={()=>setShowSync(false)}/>}
  </div>
}

function goalDescription(h:Habit) { if(h.type==='daily_check') return `Check off · ${h.days.map(d=>weekdays[d]).join(', ')}`; if(h.type==='weekly_frequency') return `${h.target} sessions per week${h.durationTarget?` · ${h.durationTarget} min/session`:''}`; if(h.type==='scheduled_frequency') return `${h.days.map(d=>weekdays[d]).join(', ')} · ${h.durationTarget?`${h.durationTarget} min`: 'completion'}`; if(h.type==='weekly_quantity') return `${h.target} ${h.unit} per week`; return `${h.target} ${h.unit} per day` }
function HistoryGrid({habits,records,activities,onSelect}:{habits:Habit[];records:DayRecord[];activities:Activity[];onSelect:(d:string)=>void}) {
  const days=Array.from({length:182},(_,i)=>{const d=new Date();d.setDate(d.getDate()-(181-i));return localDate(d)})
  const level=(date:string)=>{const vals=habits.map(h=>{const ratio=completionRatio(h,records.find(x=>x.habitId===h.id&&x.date===date),activities.filter(x=>x.habitId===h.id&&x.date===date));return ratio<0?null:ratio}).filter(x=>x!==null) as number[];if(!vals.length||!vals.some(x=>x>0))return 0;return Math.ceil(vals.reduce((s,x)=>s+Math.min(1,x),0)/vals.length*5)}
  return <div className="panel history-panel"><div className="panel-heading"><div><div className="section-kicker">LAST 26 WEEKS</div><h2>Your activity</h2></div><span className="date-caption">{records.length+activities.length} entries</span></div><div className="history-grid">{days.map(d=><button key={d} title={d} onClick={()=>onSelect(d)} style={{background:['#edf0e9','#dce9d8','#b6d1b5','#8fb497','#638d70'][Math.min(4,level(d))]}}/>)}</div><div className="heatmap-legend"><span>Less</span>{['#edf0e9','#dce9d8','#b6d1b5','#8fb497','#638d70'].map(c=><i key={c} style={{background:c}}/>)}<span>More</span></div><p className="helper-text">Select a day to open it in your weekly dashboard. This history view will expand to a full-year, habit-filterable graph in a later build.</p></div>
}

function HabitModal({habit,onClose,onSave,onArchive}:{habit?:Habit|null;onClose:()=>void;onSave:(h:Habit)=>void;onArchive?:(h:Habit)=>void}) {
  const [name,setName]=useState(habit?.name||'')
  const [type,setType]=useState<GoalType>(habit?.type||'weekly_frequency')
  const [target,setTarget]=useState(String(habit?.target??5))
  const [unit,setUnit]=useState(habit?.unit||'minutes')
  const [duration,setDuration]=useState(String(habit?.durationTarget??30))
  const [hasDuration,setHasDuration]=useState(habit?.durationTarget!==undefined&&habit?.durationTarget!==0)
  const [flexible,setFlexible]=useState(habit?.flexible??false)
  const [activities,setActivities]=useState(habit?.activities.join(', ')||'')
  const [days,setDays]=useState<number[]>(habit?.days||[0,1,2,3,4])
  const [color,setColor]=useState(habit?.color||palette[0])
  const checkHabit = type==='daily_check'
  const toggleDay=(d:number)=>setDays(old=>old.includes(d)?old.filter(x=>x!==d):[...old,d].sort())
  const chooseType=(value:GoalType)=>{
    setType(value)
    if (value==='daily_check') { setDays([0,1,2,3,4,5,6]); setFlexible(false); setHasDuration(false) }
  }
  const submit=()=>{
    if(!name.trim()) return
    onSave({
      id:habit?.id||makeId(),
      name:name.trim(),
      type,
      target:checkHabit?1:Math.max(1,Number(target)||1),
      unit:checkHabit?'check':unit,
      days,
      durationTarget:checkHabit||!hasDuration?undefined:Math.max(1,Number(duration)||1),
      flexible:checkHabit?false:flexible,
      activities:checkHabit||!flexible?[]:activities.split(',').map(x=>x.trim()).filter(Boolean),
      color,
      archived:false,
    })
  }
  return <div className="modal-backdrop" onMouseDown={onClose}><div className="modal" onMouseDown={e=>e.stopPropagation()}>
    <div className="modal-head"><div><div className="section-kicker">A NEW THING TO NURTURE</div><h2>{habit?'Edit habit':'Create a habit'}</h2></div><button className="icon-btn" onClick={onClose}><X/></button></div>
    <div className="modal-body">
      <label>Habit name<input autoFocus value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Floss, cello, read"/></label>
      <label>Goal type<select value={type} onChange={e=>chooseType(e.target.value as GoalType)}>
        <option value="daily_check">Check off — done or not done</option>
        <option value="weekly_frequency">Weekly frequency — sessions per week</option>
        <option value="scheduled_frequency">Scheduled days — specific weekdays</option>
        <option value="daily_quantity">Daily quantity — amount per day</option>
        <option value="weekly_quantity">Weekly quantity — total per week</option>
      </select></label>
      {checkHabit?<p className="helper-text">A simple done or not done for the day. Flossing, medication, and making the bed fit here.</p>:<>
        <div className="form-row"><label>{type==='weekly_frequency'?'Sessions per week':type==='scheduled_frequency'?'Scheduled days per week':type==='weekly_quantity'?'Weekly target':'Daily target'}<input type="number" min="1" value={target} onChange={e=>setTarget(e.target.value)}/></label><label>Unit<select value={unit} onChange={e=>setUnit(e.target.value)}><option>minutes</option><option>hours</option><option>sessions</option><option>pages</option><option>glasses</option><option>%</option><option>times</option></select></label></div>
        <div className="check-row"><label className="checkbox-label"><input type="checkbox" checked={hasDuration} onChange={e=>setHasDuration(e.target.checked)}/> Add a duration target per session/day</label></div>
        {hasDuration&&<label>Duration target (minutes)<input type="number" min="1" value={duration} onChange={e=>setDuration(e.target.value)}/></label>}
      </>}
      <div><div className="field-title">Days of the week</div><div className="day-picker">{weekdays.map((d,i)=><button type="button" key={d} className={days.includes(i)?'selected':''} onClick={()=>toggleDay(i)}>{d.slice(0,1)}</button>)}</div><p className="helper-text">{checkHabit?'Choose the days you want to check this off.':'These days are the ones that count toward the week.'}</p></div>
      {!checkHabit&&<div className="check-row"><label className="checkbox-label"><input type="checkbox" checked={flexible} onChange={e=>setFlexible(e.target.checked)}/> Allow multiple named activities toward this habit</label></div>}
      {!checkHabit&&flexible&&<label>Suggested activities <span className="optional">(comma separated)</span><input value={activities} onChange={e=>setActivities(e.target.value)} placeholder="Emails, side project, reading"/></label>}
      <div><div className="field-title">Habit color</div><div className="color-picker">{palette.map(c=><button key={c} type="button" className={color===c?'chosen':''} style={{background:c}} onClick={()=>setColor(c)}/>)}</div></div>
    </div>
    <div className="modal-foot">{habit&&onArchive&&<button className="danger-button" onClick={()=>onArchive(habit)}><Archive size={15}/> Archive</button>}<div className="spacer"/><button className="secondary-button" onClick={onClose}>Cancel</button><button className="primary-button" onClick={submit} disabled={!name.trim()}>{habit?'Save changes':'Create habit'}</button></div>
  </div></div>
}

const minuteChoices = [{mins:5,label:'5m'},{mins:10,label:'10m'},{mins:15,label:'15m'},{mins:30,label:'30m'},{mins:45,label:'45m'},{mins:60,label:'1h'},{mins:90,label:'1.5h'},{mins:120,label:'2h'}]
const percentChoices = [25,50,75,100]

function EntryModal({habit,date,record,activities,timer,elapsed,recordedPercent,onClose,onSick,onSaveAmount,onSavePercent,onAddActivity,onStartTimer,onPause,onResume,onFinish,onDiscard,onDeleteActivity}:{habit:Habit;date:string;record?:DayRecord;activities:Activity[];timer?:Timer;elapsed:(t:Timer)=>number;recordedPercent:number;onClose:()=>void;onSick:()=>void;onSaveAmount:(n:number)=>void;onSavePercent:(n:number)=>void;onAddActivity:(name:string,minutes:number)=>void;onStartTimer:(name:string)=>void;onPause:(t:Timer)=>void;onResume:(t:Timer)=>void;onFinish:(t:Timer)=>void;onDiscard:(t:Timer)=>void;onDeleteActivity:(id:string)=>void}) {
  const [amount,setAmount]=useState('')
  const [percent,setPercent]=useState(String(Math.round(readPercent(record)) || 50))
  const [activity,setActivity]=useState(habit.activities[0]||'')
  const [custom,setCustom]=useState('')
  const [minutes,setMinutes]=useState('15')
  const totalMinutes=minutesOf(activities)
  const recorded=Math.max(0, recordedPercent)
  const marked=Math.round(readPercent(record))
  const timed=habit.type!=='daily_check' && (habit.unit==='minutes' || habit.unit==='hours' || (habit.durationTarget??0)>0 || habit.type==='weekly_frequency' || habit.flexible)
  const sessionName=()=>custom.trim() || (activity && activity!=='Other' ? activity : habit.name)
  const logMinutes=(value:number)=>{ if(value>0) onAddActivity(sessionName(), value) }
  const prettyDate=new Date(`${date}T12:00:00`).toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'})
  const goalLabel=habit.type==='daily_check'?'Done or not done':habit.type==='weekly_frequency'?`${habit.target} sessions / week`:habit.type==='weekly_quantity'?`${habit.target} ${habit.unit} / week`:habit.type==='scheduled_frequency'?habit.days.map(d=>weekdays[d]).join(', '):`${habit.target} ${habit.unit} / day`
  const timerSeconds=timer?elapsed(timer):0
  return <div className="modal-backdrop" onMouseDown={onClose}><div className="modal entry-modal" onMouseDown={e=>e.stopPropagation()}>
    <div className="modal-head"><div><div className="section-kicker">DAILY CHECK-IN</div><h2>{habit.name}</h2><p className="subtitle small-subtitle">{prettyDate}</p></div><button className="icon-btn" onClick={onClose}><X/></button></div>
    <div className="modal-body">
      <div className="entry-goal"><div><span>YOUR GOAL</span><strong>{goalLabel}</strong></div><div className="entry-progress"><strong>{recorded}%</strong><span>{habit.type==='weekly_frequency'||habit.type==='weekly_quantity'?'this week':'recorded'}</span></div></div>
      {record?.sick?<div className="sick-notice"><HeartPulse/> This habit is marked as a sick day. Progress is excluded from the goal.</div>:habit.type==='daily_check'?<div className="check-actions"><button type="button" className={recorded>=100?'primary-button':'secondary-button'} onClick={()=>onSavePercent(100)}><Check size={18}/> Done</button><button type="button" className={recorded<=0?'primary-button':'secondary-button'} onClick={()=>onSavePercent(0)}>Not yet</button></div>:<>
        {timed&&<>
          <div className="section-kicker">ADD TIME</div>
          {habit.activities.length>0&&<div className="choice-row">{habit.activities.map(name=><button type="button" key={name} className={`choice-chip ${activity===name&&!custom?'selected':''}`} onClick={()=>{setActivity(name);setCustom('')}}>{name}</button>)}</div>}
          <div className="choice-row">{minuteChoices.map(choice=><button type="button" key={choice.mins} className="choice-chip" onClick={()=>logMinutes(choice.mins)}>{choice.label}</button>)}</div>
          {timer?<div className="timer-card"><div className="timer-label"><span className="pulse-dot"/> {timer.pausedAt?'Timer paused':'Timer running'}</div><div className="timer-display">{new Date(timerSeconds*1000).toISOString().slice(11,19)}</div><div className="timer-actions">{timer.pausedAt?<button type="button" className="secondary-button" onClick={()=>onResume(timer)}><Play size={15}/> Resume</button>:<button type="button" className="secondary-button" onClick={()=>onPause(timer)}><Pause size={15}/> Pause</button>}<button type="button" className="primary-button" onClick={()=>onFinish(timer)}><Check size={15}/> Finish & save</button><button type="button" className="icon-btn" title="Discard timer" onClick={()=>onDiscard(timer)}><Trash2 size={16}/></button></div></div>:<div className="timer-start-row"><button type="button" className="timer-start" onClick={()=>onStartTimer(sessionName())}><Play size={16} fill="currentColor"/> Start timer</button><span>Or track a session as it happens</span></div>}
          <div className="manual-entry"><div className="field-title">Or type a time</div><div className="form-row"><label>Minutes<input type="number" min="1" inputMode="numeric" value={minutes} onChange={e=>setMinutes(e.target.value)}/></label><label>Session name<input value={custom} onChange={e=>setCustom(e.target.value)} placeholder={sessionName()}/></label></div><button type="button" className="secondary-button full-button" onClick={()=>logMinutes(Number(minutes))}><Plus size={15}/> Add this time</button></div>
        </>}
        <div className="section-kicker">{timed?'OR MARK THE DAY':'HOW MUCH DID YOU DO?'}</div>
        <div className="choice-row">{percentChoices.map(value=><button type="button" key={value} className={`choice-chip ${marked===value?'selected':''}`} onClick={()=>{setPercent(String(value));onSavePercent(value)}}>{value}%</button>)}</div>
        {habit.unit!=='%'&&habit.unit!=='minutes'&&habit.unit!=='hours'&&<div className="choice-row">{[1,2,3,5,10].map(value=><button type="button" key={value} className="choice-chip" onClick={()=>onSaveAmount(value)}>{value} {habit.unit}</button>)}</div>}
        <label>{habit.unit==='%'?'Or type a percentage':`Or type an amount (${habit.unit})`}<input type="number" min="0" inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)} placeholder="Type today's progress"/></label>
        <button type="button" className="primary-button full-button" onClick={()=>onSaveAmount(Number(amount)||0)}>Save amount</button>
        <input type="range" min="0" max="100" step="5" value={percent} onChange={e=>setPercent(e.target.value)}/><div className="range-value">{percent}% complete</div>
        <button type="button" className="secondary-button full-button" onClick={()=>onSavePercent(Number(percent)||0)}>Save percentage</button>
        <div className="activity-list"><div className="field-title">Recorded sessions</div>
          {activities.map(a=><div className="activity-line" key={a.id}><span><Leaf size={14}/>{a.name}</span><strong>{fmtMinutes(a.seconds)}</strong><button type="button" className="icon-btn tiny" onClick={()=>onDeleteActivity(a.id)}><X size={14}/></button></div>)}
          {!activities.length && marked>0 && <div className="activity-line"><span><Leaf size={14}/> Marked complete</span><strong>{marked}%</strong></div>}
          {!activities.length && (record?.amount??0)>0 && marked===0 && <div className="activity-line"><span><Leaf size={14}/> Logged</span><strong>{record?.amount} {habit.unit}</strong></div>}
          {!activities.length && marked<=0 && !(record?.amount) && <p className="helper-text">No sessions recorded yet.</p>}
        </div>
        {timed&&<div className="entry-total"><span>Total recorded today</span><strong>{Math.round(totalMinutes)} min</strong></div>}
      </>}
      <button type="button" className={`sick-toggle ${record?.sick?'selected':''}`} onClick={onSick}><HeartPulse size={17}/><span>{record?.sick?'Undo sick day':'Mark this habit as a sick day'}</span><small>Excluded from goals and streaks</small></button>
    </div>
    <div className="modal-foot"><div className="spacer"/><button type="button" className="secondary-button" onClick={onClose}>Done</button></div>
  </div></div>
}

export default App
