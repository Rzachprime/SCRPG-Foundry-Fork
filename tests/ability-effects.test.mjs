import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAbilityEffects as parse } from "../module/ability-effects.js";

const effect=(kind,...ranks)=>({kind,ranks});
const cases=(rules,...effects)=>assert.deepEqual(parse(rules),{effects});

test("direct actions default to Mid and a following use statement overrides only that action",()=>{
    cases("Attack.",effect("damage","mid"));
    cases("Hinder a target; use your Max die.",effect("hinder","max"));
    cases("Boost using [Quality] and use the Min die.",effect("boost","min"));
    cases("Attack + Boost with Min.",effect("damage","mid"),effect("boost","min"));
    cases("Attack. Use your Max die. Boost. Hinder using Min.",
        effect("damage","max"),effect("boost","mid"),effect("hinder","min"));
});

test("rank sums and repeat actions are different effect proposals",()=>{
    cases("Attack using Max+Mid+Min dice.",effect("damage","max","mid","min"));
    cases("Boost with your Min die plus your Max die.",effect("boost","min","max"));
    cases("Attack with Mid and Min dice; Attack with Max.",
        effect("damage","mid","min"),effect("damage","max"));
    cases("Attack with Mid and Boost with Max.",
        effect("damage","mid"),effect("boost","max"));
    cases("Attack using [Power], then Hinder with Min.",
        effect("damage","mid"),effect("hinder","min"));
});

test("explicit rank choices are not preselected or parallel effects",()=>{
    cases("Attack with Min or Max.",{kind:"damage",ranks:[],choices:[["min"],["max"]]});
    cases("Boost. Use either your Min+Mid dice or your Max die.",
        {kind:"boost",ranks:[],choices:[["min","mid"],["max"]]});
    cases("Attack with your Min die or your Max die; Hinder with your Mid die.",
        {kind:"damage",ranks:[],choices:[["min"],["max"]]},effect("hinder","mid"));
    cases("Attack with Min die or Max+Mid dice.",
        {kind:"damage",ranks:[],choices:[["min"],["max","mid"]]});
});

test("reads a native ability document and a narrow set of transparent rich text tags",()=>{
    const ability={type:"ability",system:{type:"A",gameText:
        "<p><strong>Att</strong>ack using &#91;Power&#93;.</p><p>Use your Max&plus;Min dice.</p>"}};
    const original=structuredClone(ability);
    assert.deepEqual(parse(ability),{effects:[effect("damage","max","min")]});
    assert.deepEqual(ability,original);
    cases("<p>Attack</p>\r\n<p>Use your Max die</p>",effect("damage","max"));
    cases("Boost&NBSP;with Max.",effect("boost","max"));
});

test("offers a single die only for a complete explicit roll-and-result expression",()=>{
    assert.deepEqual(parse("Roll only your Status die. Attack using the result."),
        {die:"status",effects:[effect("damage")]});
    assert.deepEqual(parse("Roll a d8, then Boost using that result"),
        {die:"d8",effects:[effect("boost")]});
    assert.deepEqual(parse("Roll your single Power die; Hinder using the result."),
        {die:"power",effects:[effect("hinder")]});
    assert.deepEqual(parse("Roll your Quality die. Attack using the result."),
        {die:"quality",effects:[effect("damage")]});
    for (const text of ["Attack using your Power die.","Roll a d8 + d6. Attack using the result.",
        "Roll a d20. Attack using the result.","Roll a d8. Attack using Min.",
        "Roll only your Status die. Attack using the result. Hinder using that result.",
        "Roll your Status die. If high, Attack using the result.",
        "Roll your Status die. Attack all targets using the result.",
        "Roll a d8. Attack using the result or your Min die."]) assert.equal(parse(text),null,text);
});

test("never returns a recognized prefix when a clause requires adjudication",()=>{
    for (const text of [
        "Attack if you have advantage.","Attack, then if it hits, Hinder with Min.",
        "Hinder all enemies with Min.","Hinder the target using Min.",
        "Attack two targets with Max.","Boost yourself using Mid.",
        "Boost an ally using [Quality].","Boost and Hinder with Min.",
        "Attack + Boost or Hinder with Min.","Attack. Boost using the amount of damage dealt.",
        "Attack using Min and add +2.","Attack using 2d6.","Attack using Max or d8.",
        "Attack with Min+Mid or Max.","Attack with Mid+Mid.","Attack with Mid or Mid.",
        "Attack with either Min.","Attack with a die from another roll.",
        "Attack using [Unknown].","Attack using [Power if wounded].",
        "Attack with Mid. Then recover Health.","Attack with Mid. Use Max.",
        "Attack; Attack; Attack; Attack.","Attacks with Min.",
        "Attack <!-- Do something else -->.","Attack <span hidden>against yourself</span>.",
        "<a href='example'>Hinder</a>.","Attack [[/roll d8]].","Attack. @UUID[other]",
        "Use Max. Attack.","Attack with Min. A new target."
    ]) assert.equal(parse(text),null,text);
});

test("unreadable data and non-action documents stay manual",()=>{
    for (const ability of [null,undefined,42,{}, {system:{gameText:[]}},
        {type:"principle",system:{gameText:"Attack."}},
        {type:"ability",system:{type:"I",gameText:"Attack."}},
        {type:"ability",system:{type:"R",gameText:"Attack."}},
        " ".repeat(1250)+"Attack."]) assert.equal(parse(ability),null);
});
