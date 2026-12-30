export type Value = string | string[]
export type Point = [number, number]
export interface PlanRow { a?: string; b?: string; c?: string }
export type Line = { h: string } | { t: string; v: string } | { table: string[][] }

export interface Client {
  id: string; kind: 'client'; name: string; phone: string; birth: string
  notes: string; alerts: string; archived: boolean; created: number; updated: number
}
export interface Assessment {
  id: string; kind: 'assessment'; clientId: string; schema: number
  status: 'draft' | 'signed'
  v: Record<string, Value>; plan: PlanRow[]; sig: Point[][]
  created: number; updated: number; signedAt?: number
  /** The document exactly as it was shown when it was signed. */
  doc?: Line[]
  /** The signed assessment that this one corrects. */
  replaces?: string
  /** The assessment that the health answers were copied from, and whether they were approved again. */
  prefilledFrom?: string; confirmed?: boolean
}
export interface Log { id: string; kind: 'log'; clientId: string; at: number; act: string }
export interface Settings {
  id: 'settings'; kind: 'settings'; therapist: string; recovery: string
  lockMinutes: number; created: number; lastExport?: number; lastChange?: number
}
export type Rec = Client | Assessment | Log | Settings
