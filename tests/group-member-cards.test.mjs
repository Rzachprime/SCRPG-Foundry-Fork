import assert from "node:assert/strict";
import {test} from "node:test";
import {groupDamageSaves,groupOccupancy} from "../module/npcs/rules.js";
import {createMemberCard, reconcileMemberCards, applyMemberCardSaves, memberCardSlots, changeRosterSlot} from "../module/npcs/group-member-cards.js";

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


test("knocking out and restoring a named slot changes only that member, not its source", () => {
    const roster = [card("first"), {...card("second"), die:"d10"}];
    const change = changeRosterSlot(roster,{d8:2,d10:1},0,{card:roster[1]},"toggle");
    assert.equal(change.counts.d8,2);
    assert.equal(change.counts.d10,0);
    assert.equal(change.defeated,1);
    assert.equal(change.cards[0].knockedOut,false);
    assert.equal(change.cards[1].knockedOut,true);
    assert.equal(change.cards[1].die,"d10");
    assert.equal(groupOccupancy(change.counts,change.defeated),3);
    const restored = changeRosterSlot(change.cards,change.counts,change.defeated,{card:change.cards[1]},"toggle","d4");
    assert.equal(restored.counts.d10,1);
    assert.equal(restored.counts.d4,0);
    assert.equal(restored.defeated,0);
    assert.equal(restored.cards[1].knockedOut,false);
    assert.equal(source.system.dieType,"d8");
});

test("removing or restoring anonymous old slots cannot discard a named card", () => {
    const roster=[card("first")];
    assert.throws(()=>changeRosterSlot(roster,{d8:1},0,{value:"d8"},"remove"),/no longer/);
    const removed = changeRosterSlot(roster,{d8:2},1,{value:"d8"},"remove");
    assert.equal(removed.counts.d8,1);
    assert.equal(removed.cards[0].id,"first");
    assert.equal(removed.defeated,1);
    const restored = changeRosterSlot(removed.cards,removed.counts,1,{knockedOut:true},"toggle","d12");
    assert.equal(restored.counts.d12,1);
    const gone = changeRosterSlot(restored.cards,restored.counts,0,{card:roster[0]},"remove");
    assert.equal(gone.counts.d8,0);
    assert.equal(gone.cards.length,0);
    assert.equal(gone.counts.d12,1);
    assert.throws(()=>changeRosterSlot(gone.cards,gone.counts,0,{card:roster[0]},"toggle"),/no longer/);
});
