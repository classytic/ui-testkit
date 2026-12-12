import type { Row } from "./types";
import { price } from "@/components/price";
export function Orders(rows: Row[] = []) { return rows.map(() => price(2)); }
