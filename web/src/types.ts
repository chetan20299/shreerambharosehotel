import { billNumber, type BillPrint, type DayLocks, type ShiftLock, type ShiftPrint } from '../../functions/src/orders';

export type Role = 'admin' | 'waiter';
export type Lang = 'en' | 'gu' | 'hi';
export type PriceCategory = 'ac' | 'nonac';

export interface User {
  id: string; username: string; displayName: string; role: Role; active: boolean; language?: Lang;
  createdAt?: string | null; lastLoginAt?: string | null;
  /** Phone of the last login. */ deviceName?: string; deviceAt?: string | null;
  /** Only in the admin's user list: the phones this person is logged in on now, and when each was last used. */
  phones?: { name: string; at: string | null }[];
  /** Only in the admin's user list; missing until the person logs in or gets a new password. */
  password?: string;
}
export interface MenuCategory { id: string; name: string; active: boolean; sort: number }
export interface MenuItem {
  id: string; name: string; price: number; acPrice: number | null; type: 'fixed' | 'custom'; isThali: boolean;
  active: boolean; description: string; sort: number; categoryId: string;
  /** Hidden in that hall (each hall has its own menu and prices). */
  hideAc?: boolean; hideNonac?: boolean;
}
export const inHall = (m: Pick<MenuItem, 'hideAc' | 'hideNonac'>, hall: PriceCategory) => !(hall === 'ac' ? m.hideAc : m.hideNonac);
export interface MenuData { categories: MenuCategory[]; items: MenuItem[] }
/** Price for a hall: AC price if set, otherwise the Non-AC price. */
export const priceFor = (m: Pick<MenuItem, 'price' | 'acPrice'>, cat: PriceCategory) => (cat === 'ac' ? m.acPrice ?? m.price : m.price);

export type Payment = 'cash' | 'online';
export type FixtureType = 'wall' | 'entry' | 'exit' | 'desk' | 'service' | 'washbasin' | 'kitchen' | 'door' | 'toilet' | 'stairs' | 'water' | 'tv' | 'plant' | 'window' | 'pillar' | 'custom';
export const FIXTURE_TYPES: FixtureType[] = ['wall', 'entry', 'exit', 'desk', 'service', 'washbasin', 'kitchen', 'door', 'toilet', 'stairs', 'water', 'tv', 'plant', 'window', 'pillar', 'custom'];
export interface LayoutTable { id: string; label: string; seats: 2 | 4 | 6 | 8; x: number; y: number }
/** `label`: own name written on the block (required for 'custom', optional to rename any other element). */
export interface Fixture { id: string; type: FixtureType; x: number; y: number; label?: string }
export interface HallLayout { cols: number; rows: number; tables: LayoutTable[]; fixtures: Fixture[] }
export interface Layout { halls: Record<PriceCategory, HallLayout> }
/** One open order on a table. Status keys: `<tableId>` = part A, `<tableId>__B` = part B … (split table). */
export interface TableBusy {
  orderId: string; orderNo: number; shift?: number; waiterId: string; waiterName: string; since: string | null;
  /** Split table: persons in this part and who they are (name / remark). */
  persons?: number; seatName?: string;
  /** Merged bill: all its tables, e.g. "3+5". */
  group?: string;
}
export interface TableSlot extends TableBusy { key: string; seat: string }
/** Order number of a busy table, as printed on its bill ("S2-07"). */
export const tableOrderNo = (s: Pick<TableBusy, 'orderNo' | 'shift'>) => (s.shift ? billNumber(s.orderNo, s.shift) : String(s.orderNo));
/** Split parts are lettered A, B, C … (at most one per seat). */
export const PARTS = 'ABCDEFGH';
/** One colour per merged group (not the free / mine / busy table colours). */
export const MERGE_COLORS = ['#4F46E5', '#DB2777', '#0D9488', '#7C3AED', '#0284C7', '#65A30D', '#C026D3', '#475569'];
/** Merged groups (one bill over several tables) numbered 1, 2, … by order no, each with its own colour. */
export const mergeGroups = (status: Record<string, TableBusy>) => {
  const bills = [...new Map(Object.values(status).filter((v) => v.group).map((v) => [v.orderId, v])).values()].sort((a, b) => a.orderNo - b.orderNo);
  return new Map(bills.map((v, i) => [v.orderId, { n: i + 1, color: MERGE_COLORS[i % MERGE_COLORS.length]!, label: v.group! }]));
};
export const slotKey = (tableId: string, seat: string) => (seat === 'A' ? tableId : `${tableId}__${seat}`);
/** Open orders on one table, part A first. */
export const slotsAt = (status: Record<string, TableBusy>, tableId: string): TableSlot[] => Object.entries(status)
  .filter(([k]) => k === tableId || k.startsWith(`${tableId}__`))
  .map(([key, v]) => ({ ...v, key, seat: key === tableId ? 'A' : key.slice(tableId.length + 2) }))
  .sort((a, b) => a.seat.localeCompare(b.seat));
/** Status keys to clear: every table / split part held by `orderId`; without an order, exactly that key (manual "Free"). */
export const keysToFree = (status: Record<string, { orderId?: string } | undefined>, key: string, orderId?: string) =>
  orderId ? Object.keys(status).filter((k) => status[k]?.orderId === orderId) : status[key] ? [key] : [];
/** Status keys that point to the merged bill: its own tables, the tables of the bills merged into it, and joined free tables. */
export const keysToMerge = (status: Record<string, { orderId?: string } | undefined>, targetId: string, srcIds: string[], freeTableIds: string[]) =>
  [...Object.keys(status).filter((k) => status[k]?.orderId === targetId || srcIds.includes(status[k]?.orderId ?? '')), ...freeTableIds];
export interface TablesData { layout: Layout; status: Record<string, TableBusy> }

export interface OrderItem {
  menuItemId: string; name: string; type: 'fixed' | 'custom'; isThali: boolean;
  quantity: number; unitPrice: number; amount: number; description: string;
}
export interface Order {
  id: string; billNo: string; date: string; time: string; waiterId: string; waiterName: string;
  tableId: string; tableLabel: string; items: OrderItem[];
  /** Payable: items − discount (0 for a guest bill). */
  total: number;
  status: 'confirmed' | 'billed' | 'cancelled'; createdAt: string; printCount?: number; cancelReason?: string;
  offline?: boolean; conflict?: boolean; priceCategory?: PriceCategory;
  /** Shift it counts in; `date` is the hotel's day (a 12:30 AM bill of a late Shift 2 keeps the previous date). */
  shift?: number;
  subtotal?: number; discount?: number; guest?: boolean; payment?: Payment | null;
  /** Guest bill: guest's name / remark (optional). */
  guestName?: string;
  /** Split table: persons in this part and who they are. */
  persons?: number; seatName?: string;
  /** Merged bill: every table it covers (tableId = the first one). */
  tableIds?: string[];
  /** Parcel / take-away order (no table). */
  parcel?: boolean;
  /** Table marked free by hand while this bill was not printed (who / when). */
  freedAt?: string | null; freedByName?: string;
  /** Every print / share, how often it was shared, and extra prints the admin allowed. */
  prints?: BillPrint[]; shareCount?: number; printExtra?: number;
}
export type { BillPrint, DayLocks, ShiftLock, ShiftPrint };
/** Open bill whose table was freed by hand before it was printed → shown with a warning label. */
export const freedUnprinted = (o: Pick<Order, 'freedAt' | 'printCount' | 'status'>) => !!o.freedAt && !(o.printCount ?? 0) && o.status !== 'cancelled';
export interface Bucket { key: string; label: string; orders: number; amount: number; thalis?: number; discount?: number; /** Custom "Extra" amounts inside `amount`. */ extra?: number;
  /** Halls: the part paid by cash / online (extras inside it, thalis in those bills). */
  cash?: number; online?: number; extraCash?: number; extraOnline?: number; thalisCash?: number; thalisOnline?: number;
  /** Users: how many extras (`extra` = their amount), and their bills in the AC hall, the Non-AC hall and as parcels. */ extras?: number; ac?: number; nonac?: number; parcel?: number; /** Users: bills with a discount, guest bills. */ discounts?: number; guests?: number }
export interface Summary {
  orderCount: number; cancelledCount: number; totalAmount: number; thaliCount: number; extraAmount: number;
  grossAmount?: number; discountAmount?: number; discountOrders?: number; discountThalis?: number;
  guestCount?: number; guestAmount?: number; guestThalis?: number; cashAmount?: number; onlineAmount?: number; unpaidAmount?: number;
  parcelCount?: number; parcelAmount?: number;
  byItem: { menuItemId: string; name: string; isThali: boolean; type: string; quantity: number; amount: number }[];
  byDay: Bucket[]; byWaiter: Bucket[]; byTable: Bucket[]; byCategory?: Bucket[]; byHour?: Bucket[]; byShift?: Bucket[];
}
export interface ShiftReport {
  date: string; shift: number; summary: Summary; openingCash: number;
  expensesTotal: number;
  /** Shifts that have bills on this day (also ones the admin removed since). */
  dayShifts?: number[];
  /** Opening cash of the shift after this one; null = not entered yet. */
  nextOpening?: number | null;
  /** Round off of the cash in hand: added (+) or taken off (−); 0 = none. */
  cashAdjust?: number;
  /** Each time this report was printed (admin only). */
  prints?: ShiftPrint[];
  /** Closed shift (a waiter printed or sent its report): only the admin changes it. */
  lock?: ShiftLock;
  /** Prints and shares by waiters (they may have a limit). */
  waiterPrints?: number;
  /** First bill of the shift / when its report was printed (ISO time); null = not yet or not known. */
  startAt?: string | null; endAt?: string | null; /** First bill of the next shift of the same day. */ nextStart?: string;
}
export type ShiftRowKey = 'acCash' | 'acOnline' | 'nonacCash' | 'nonacOnline' | 'extraCash' | 'extraOnline' | 'cash' | 'online' | 'opening' | 'expenses' | 'nextOpening' | 'discount' | 'guest';
/** Added to / subtracted from the final amount, or only shown. */
export type ShiftOp = '+' | '-' | '';
export interface ShiftSetup { rows: Record<ShiftRowKey, { show: boolean; op: ShiftOp }>; /** Also print bills, thalis, guest, discount and items. */ details: boolean }
/** Printed text size per part of the bill: 1 normal, 2 tall (2× height), 3 large (2× width and height). */
export type PrintSize = 1 | 2 | 3;
export interface PrintFont { name: PrintSize; order: PrintSize; items: PrintSize; total: PrintSize; payment: PrintSize }
export interface Settings {
  hotelName: string; address: string; phone: string; gstin: string; footer: string; paperWidth: 58 | 80;
  printFont?: PrintFont;
  /** The hotel's shifts, in the order of the day (Settings → Shifts). */
  shifts?: { id: number; name?: string; start: string; end: string }[];
  /** Which rows the shift report shows, adds and subtracts. */
  shiftReport?: ShiftSetup;
  /** How often a waiter may print one bill / one shift report. */
  printLimit?: PrintLimit;
}
export interface PrintLimit { bill: { on: boolean; max: number }; shift: { on: boolean; max: number } }
/** One line of the admin's history (Checks page). */
export interface AuditEntry {
  id: string; at: string | null; date: string; shift?: number; by: string; byName: string;
  type: 'opening' | 'adjust' | 'merge' | 'delete' | 'lock' | 'unlock' | 'allow' | 'device' | 'mismatch' | 'removed';
  /** Cash: old and new amount (null = not entered). */ from?: number | null; to?: number | null;
  /** Bill numbers + amounts: merged `no` (amount) into `into`, new total `total`; deleted `nos`; allowed `no`. */
  no?: string; into?: string; nos?: string[]; amount?: number; total?: number;
  /** Deleted (`removed`): what it was, its name (expense, dish, category, person, table; for a bill: the reason or the dishes taken off) and the bill `no`. */
  what?: 'expense' | 'menuItem' | 'category' | 'user' | 'bill' | 'billItem' | 'table'; label?: string;
  /** New phone: name of the old and the new one. */ oldDevice?: string; device?: string;
}
/** GET /deleted: everything deleted on a day (`delete`, `merge` and `removed` entries, newest first). */
export interface DayDeleted { date: string; rows: AuditEntry[] }
/** GET /checks: one day for the admin. */
export interface DayChecks {
  date: string; closed: boolean; audit: AuditEntry[]; locks: DayLocks;
  /** Order numbers per shift: last one given out, bills that exist, merged away / deleted ones, and how many are missing without a reason. */
  numbers: { shift: number; last: number; have: number; merged: string[]; deleted: string[]; missing: number; missingNos?: string[] }[];
  waiters: Bucket[];
  /** Open bills: never printed, or changed after the print (`printCount` > 0). */
  open: { id: string; billNo: string; total: number; waiterName: string; priceCategory?: PriceCategory; parcel?: boolean; printCount: number; shift: number }[];
}
export interface PrintRow { id?: string; billNo: string; total: number; waiterId?: string; waiterName: string; prints: BillPrint[] }
export interface MonthlySummary extends Summary { month: string; updatedAt?: string }

export interface Expense { id: string; description: string; amount: number; date: string; time: string; addedBy: string; addedByName: string; /** Shift it was added for (older entries: from the time). */ shift?: number }
