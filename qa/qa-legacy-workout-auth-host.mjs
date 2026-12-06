import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {Script} from "node:vm";
const path="shared/legacy-workout-auth-v7.js";
const original=readFileSync("public/"+path);
const built=readFileSync("dist/"+path);
const hash=createHash("sha1").update("blob "+original.length+"\0").update(original).digest("hex");
assert.equal(hash,"420012cfbf1851d06a6ddd85214147378ed5154d");
assert.deepEqual(built,original);
new Script(original.toString("utf8"),{filename:path});
for(const page of ["workout","eating"]){
 const html=readFileSync("dist/"+page+"/index.html","utf8");
 assert(!html.includes("legacy-workout-auth-v7.js"),"Modern app must not load legacy auth");
 assert.match(html,/slg-free-app-auth\.js\?v=\d+/);
}
console.log("Legacy auth bytes and standalone modern app isolation verified.");
