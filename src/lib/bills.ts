// Bills split on this device (not in a group). localStorage, newest first.
import { useSyncExternalStore } from "react";
import { coerceBill, computeSplit, type Bill } from "./billSplit";

const KEY = "barhudking:bills";
const MAX = 30;

export interface LocalBillMeta {
  id: string;
  title: string;
  total: number;
  people: number;
  updatedAt: number;
}

let cache: Bill[] | null = null;
const listeners = new Set<() => void>();
let metaCache: LocalBillMeta[] = [];

function read(): Bill[] {
  if (cache) return cache;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    cache = (Array.isArray(raw) ? raw : []).map(coerceBill).filter((b): b is Bill => !!b);
  } catch {
    cache = [];
  }
  metaCache = toMeta(cache);
  return cache;
}

function toMeta(bills: Bill[]): LocalBillMeta[] {
  return bills.map((b) => ({ id: b.id, title: b.title, total: computeSplit(b).total, people: b.people.length, updatedAt: b.updatedAt }));
}

function write(bills: Bill[]) {
  cache = bills.slice(0, MAX);
  metaCache = toMeta(cache);
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    // storage full or blocked: keep in memory for this session
  }
  listeners.forEach((l) => l());
}

export function getLocalBill(id: string): Bill | null {
  return read().find((b) => b.id === id) ?? null;
}

export function saveLocalBill(bill: Bill) {
  write([bill, ...read().filter((b) => b.id !== bill.id)]);
}

export function deleteLocalBill(id: string) {
  write(read().filter((b) => b.id !== id));
}

export function useLocalBills(): LocalBillMeta[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => {
      read();
      return metaCache;
    },
  );
}
