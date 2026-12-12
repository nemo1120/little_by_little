import Dexie, { type Table } from 'dexie'

export type GoalType = 'weekly_frequency' | 'scheduled_frequency' | 'daily_quantity' | 'weekly_quantity' | 'daily_check'
export type Habit = {
  id: string; name: string; type: GoalType; target: number; unit: string; days: number[];
  durationTarget?: number; flexible: boolean; activities: string[]; color: string; archived?: boolean; updatedAt?: number;
}
export type DayRecord = { id: string; habitId: string; date: string; sick?: boolean; amount?: number; percent?: number; note?: string; updatedAt?: number }
export type Activity = { id: string; habitId: string; date: string; name: string; seconds: number; note?: string; updatedAt?: number }
export type Timer = { id: string; habitId: string; date: string; name: string; startedAt: number; elapsedBeforePause: number; pausedAt?: number }

class HabitDB extends Dexie {
  habits!: Table<Habit, string>
  records!: Table<DayRecord, string>
  activities!: Table<Activity, string>
  timers!: Table<Timer, string>
  constructor() {
    super('little-by-little')
    this.version(1).stores({ habits: 'id, archived', records: 'id, habitId, date, [habitId+date]', activities: 'id, habitId, date, [habitId+date]', timers: 'id, habitId' })
  }
}
export const db = new HabitDB()
export const makeId = () => crypto.randomUUID()
export const localDate = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`
