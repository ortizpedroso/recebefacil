import { createHash, randomUUID } from "node:crypto";
import type { DB } from "./db";
import { ACCEPTANCE_ITEMS, ACCEPTANCE_VERSION } from "./risk-score";
import { acceptanceLogs } from "./schema";
export const acceptanceHash=()=>createHash("sha256").update(ACCEPTANCE_ITEMS.join("\n")).digest("hex");
export function acceptanceComplete(form:FormData){return ACCEPTANCE_ITEMS.every((_,i)=>form.get(`aceite${i+1}`)==="sim")}
export async function recordAcceptance(db:DB,input:{userId:string;email:string;ip:string;userAgent:string;now?:Date}){
 const now=input.now??new Date();
 const [row]=await db.insert(acceptanceLogs).values({id:randomUUID(),userId:input.userId,email:input.email,version:ACCEPTANCE_VERSION,itemsHash:acceptanceHash(),ip:input.ip,userAgent:input.userAgent.slice(0,300),createdAt:now.toISOString()}).returning();
 return row;
}
