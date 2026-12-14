import test from "node:test";
import assert from "node:assert/strict";
import {readStudioAnalytics,analyticsQuery} from "./studio-analytics.mjs";
const req=body=>new Request("https://example.test/studio/analytics",{method:"POST",body:JSON.stringify(body)});
test("only supported periods and bounded payloads",async()=>{for(const body of [{days:0},{days:"30"},{days:3650},null])assert.equal((await readStudioAnalytics(req(body),()=>{throw Error("unexpected query")})).status,400);assert.equal((await readStudioAnalytics(req({days:30,padding:"x".repeat(600)}),()=>{throw Error("unexpected query")})).status,413);});
test("read-only parameterized aggregate",async()=>{const data={totals:{visitors_period:0},daily:[]};const result=await readStudioAnalytics(req({days:30}),async(q,p)=>{assert.equal(q,analyticsQuery);assert.deepEqual(p,[30]);assert.match(q,/^with filtered_usage/);assert.doesNotMatch(q,/\b(?:INSERT|DELETE|UPDATE|TRUNCATE)\b/i);return [{analytics:data}]});assert.deepEqual(result,{status:200,data});});
