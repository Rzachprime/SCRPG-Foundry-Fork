import assert from "node:assert/strict";
import {test} from "node:test";
import {groupDamageSaves,groupOccupancy} from "../module/npcs/rules.js";
import {createMemberCard, reconcileMemberCards, applyMemberCardSaves, memberCardSlots} from "../module/npcs/group-member-cards.js";

const source = {uuid:"Actor.Original",name:"Spark Hound",img:"hound-portrait.webp",
    prototypeToken:{texture:{src:"hound-token.webp"}},system:{dieType:"d8"}};
const card = id => createMemberCard(source,id);

test("member cards keep the dropped actor's separate art without changing its source", () => {
    assert.deepEqual(card("abc"), {id:"abc",sourceUuid:"Actor.Original",name:"Spark Hound",
        img:"hound-token.webp",die:"d8",knockedOut:false});
    assert.equal(source.system.dieType,"d8");
    assert.equal(createMemberCard({...source,prototypeToken:null},"def").img,"hound-portrait.webp");
    assert.throws(()=>createMemberCard({...source,system:{dieType:"d20"}},"ghi"));
});

test("named minion cards follow saves in visual order while anonymous rolls still count", () => {
    const counts = {d8:3,d4:1};
    const records=[card("first"),card("second")];
    assert.deepEqual(memberCardSlots(records,counts).filter(Boolean).map(slot=>slot.card?.id??slot.value),[
        "d4","first","second","d8"
    ]);
    const results=[9,2,9];
    const next=groupDamageSaves(counts,"d8",5,results);
    const nextCards=applyMemberCardSaves(records,counts,0,"d8",5,results);
    assert.deepEqual(nextCards.map(c=>[c.id,c.die,c.knockedOut]),[
        ["first","d6",false],["second","d8",true]
    ]);
    assert.deepEqual(memberCardSlots(nextCards,next.counts,1).filter(Boolean).map(s=>s.card?.id??s.value),[
        "d4","first","d6","second"
    ]);
    assert.equal(groupOccupancy(next.counts,1),4);
    assert.equal(source.system.dieType,"d8");
});

test("manual corrections cannot leave extra named cards or ghost knockout entries", () => {
    const cards=[card("first"),card("second"),{...card("old"),knockedOut:true},card("first")];
    assert.deepEqual(reconcileMemberCards(cards,{d8:1},0).map(c=>c.id),["first"]);
    assert.equal(memberCardSlots(cards,{d8:14},1).length,12);
    assert.equal(memberCardSlots([],{d6:1},1).filter(Boolean).length,2);
});
