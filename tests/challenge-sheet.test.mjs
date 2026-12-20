import {test} from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {join} from "node:path";
import {readFile,writeFile} from "node:fs/promises";
import {
    challengeRows, cleanChallengeRow, isChallengeResolved, challengeResolutionState,
    toggleChallengeMark, editChallengeRow, moveOrRemoveChallengeRow, challengeRowUpdate,
    effectiveChallengeType, validChallengeTarget
} from "../module/challenge-resolution.js";
import {withChallengeSheet,bindChallengeRowEditor} from "../module/sheets/challenge-sheet.js";

const row = (id,kind,count,checked=0,label="") => ({id,kind,count,checked,label});
const actor = (uuid, type="challenge", permitted=true) => ({uuid, type, documentName:"Actor", testUserPermission:()=>permitted});

test("legacy successes remain playable as an editable row and old difficulty maps without data loss", () => {
    const legacy={requiredSuccesses:4,successes:3,difficulty:"difficult"};
    const rows=challengeRows(legacy);
    assert.deepEqual(rows,[row("legacy-success","success",4,3)]);
    assert.equal(effectiveChallengeType(legacy),"advanced");
    assert.equal(effectiveChallengeType({challengeType:"linked",difficulty:"easy"}),"linked");
    assert.equal(isChallengeResolved(legacy),false);
    const patch=challengeRowUpdate(toggleChallengeMark(rows,rows[0].id,4));
    assert.equal(patch["system.successes"],4);
    assert.equal(isChallengeResolved({resolutionRows:patch["system.resolutionRows"]}),true);
});

test("alternative routes require all their own success rows, never a timer or empty branch", () => {
    const rows=[row("empty","or",0),row("a","success",2,2),row("b","success",1,0),
        row("or","or",0),row("timer","timer",2,2),row("c","success",1,0)];
    const model={resolutionRows:rows};
    assert.equal(isChallengeResolved(model),false);
    assert.equal(challengeResolutionState(model),"Timer Complete");
    assert.equal(isChallengeResolved({resolutionRows:toggleChallengeMark(rows,"b",1)}),true);
    assert.equal(isChallengeResolved({resolutionRows:toggleChallengeMark(rows,"c",1)}),true);
    assert.equal(isChallengeResolved({resolutionRows:[row("only","timer",1,1)]}),false);
    assert.equal(challengeResolutionState({resolutionRows:toggleChallengeMark(rows,"c",1)}),"Complete");
});

test("rows can be relabeled, removed, moved, and resized while preserving sane progress", () => {
    const rows=[row("a","success",3,2),row("b","timer",2,1)];
    assert.equal(toggleChallengeMark(rows,"b",3),null);
    assert.deepEqual(toggleChallengeMark(rows,"a",2)[0],row("a","success",3,1));
    assert.deepEqual(editChallengeRow(rows,"a",{kind:"success",label:" Plan ",count:1})[0],
        row("a","success",1,1,"Plan"));
    assert.deepEqual(editChallengeRow(rows,"a",{kind:"or",count:7})[0],row("a","or",0,0));
    assert.deepEqual(moveOrRemoveChallengeRow(rows,"b","up"),[rows[1],rows[0]]);
    assert.deepEqual(moveOrRemoveChallengeRow(rows,"a","remove"),[rows[1]]);
    assert.equal(moveOrRemoveChallengeRow([rows[1]],"b","remove"),null);
    assert.equal(cleanChallengeRow(row("a","timer",1000,800)).checked,24);
});

test("the actual sheet adapter links only a visible Challenge and handoff does not mutate either Actor", async () => {
    const owned={...actor("Actor.owner"), name:"Owner", isOwner:true,
        system:{challengeType:"linked",resolutionRows:[row("a","success",2)],nextChallengeUuid:""}};
    const next={...actor("Actor.next"), name:"Next", sheet:{render(){ opens++; }}};
    let opens=0, closes=0;
    const changed=[];
    owned.update=async patch=>{
        changed.push(patch);
        for(const [key,value] of Object.entries(patch)) owned.system[key.split(".").at(-1)]=value;
    };
    globalThis.game={user:{isGM:true}};
    globalThis.fromUuid=async id=>id===next.uuid ? next : actor(id,"villain");
    try {
        const Sheet=withChallengeSheet(class {
            actor=owned;
            isEditable=true;
            async close(){closes++;}
            get template(){return "base";}
            async getData(){return {actor:owned,plan:owned.system};}
        });
        const sheet=new Sheet();
        assert.match(sheet.template,/challenge-planner/);
        await assert.rejects(()=>sheet._linkDroppedChallenge({type:"Actor",uuid:"Actor.villain"}),/accessible Challenge/);
        assert.equal(validChallengeTarget(owned,{...next,isToken:true},game.user),false);
        assert.equal(validChallengeTarget(owned,actor("Actor.hidden","challenge",false),game.user),false);
        await sheet._linkDroppedChallenge({type:"Actor",uuid:next.uuid});
        assert.equal(owned.system.nextChallengeUuid,next.uuid);
        assert.equal((await sheet.getData()).nextName,"Next");
        await sheet._runChallengeAction({dataset:{challengeAction:"handoff"}});
        assert.equal(opens,0);
        await sheet._runChallengeAction({dataset:{challengeAction:"mark",challengeId:"a",challengeMark:"2"}});
        assert.equal((await sheet.getData()).resolutionState,"Complete");
        await sheet._runChallengeAction({dataset:{challengeAction:"handoff"}});
        assert.equal(opens,1);
        assert.equal(closes,1);
        assert.equal(changed.length,2);
        sheet.isEditable=false;
        await sheet._runChallengeAction({dataset:{challengeAction:"clear-next"}});
        assert.equal(owned.system.nextChallengeUuid,next.uuid);
    } finally {delete globalThis.game;delete globalThis.fromUuid;}
});

test("the native Handlebars templates render the two pages, editable marks, guidance and row editor", {
    skip: !process.env.FOUNDRY_APP_ROOT
}, async () => {
    const hb=createRequire(join(process.env.FOUNDRY_APP_ROOT,"package.json"))("handlebars").create();
    const load = async file => readFile(new URL("../"+file,import.meta.url),"utf8");
    const world={...actor("Actor.demo"), name:"Stabilize the Rift", isOwner:true,
        system:{challengeType:"doomsday",resolutionRows:[row("a","success",2,1,"Seal the gap"),
          row("x","or",0),row("b","success",3,0,"Move the anchor"),row("t","timer",4,2,"Pulse Builds"),{...row("linked","timer",4,4,"Evacuation"),useSceneTracker:true,trackerNote:"At Yellow"}],
          oneSuccessPerRound:true, twists:"Earlier notes <not markup>", visualization:"icons/svg/hazard.svg", objective:"Restore the ward.\nKeep civilians clear.", description:"Unstable energy.",outcome:"The ward holds."}};
    globalThis.game={user:{isGM:true}};
    try {
        const Sheet=withChallengeSheet(class {
            actor=world;isEditable=true;
            async getData(){return {actor:world,plan:world.system};}
        });
        const sheet=new Sheet(),render=hb.compile(await load("templates/sheets/challenge-planner.hbs"));
        const context=await sheet.getData();
        const overview=render({...context,linkSetup:true});
        assert.match(overview,/Restore the ward\.\nKeep civilians clear\./);
        assert.equal([...overview.matchAll(/data-challenge-action="mark"/g)].length,9);
        assert.match(overview,/aria-pressed="true"/);
        assert.match(overview,/>OR<\/span>/);
        assert.match(overview,/data-challenge-drop/);
        assert.match(overview,/Only one success can be accumulated per round/);
        assert.match(overview,/Uses the Scene Tracker/);
        assert.match(overview,/At Yellow/);
        assert.doesNotMatch(overview,/data-challenge-id="linked" data-challenge-mark=/);
        assert.match(overview,/data-scrpg-twist-log/);
        assert.match(overview,/Earlier notes &lt;not markup&gt;/);
        assert.doesNotMatch(overview,/name="system.twists"/);
        assert.match(overview,/advances the scene tracker one space/);
        const guidance=render({...context,onGuidelines:true});
        assert.match(guidance,/pp\. 197–199/);
        assert.match(guidance,/icons\/svg\/hazard\.svg/);
        assert.doesNotMatch(guidance,/name="system.objective"/);
        const readonly=render({...context,editable:false});
        assert.doesNotMatch(readonly,/data-challenge-drop|data-challenge-action="edit"/);
        const modal=hb.compile(await load("templates/apps/challenge-row-editor.hbs"))({maxMarks:24});
        assert.match(modal,/name="count".*max="24"/);
        assert.match(modal,/Use Scene Tracker/);
        if (process.env.SCRPG_CHALLENGE_PREVIEW) {
            const css=await load("dist/challenge-sheet.css");
            await writeFile(process.env.SCRPG_CHALLENGE_PREVIEW,`<!doctype html><meta charset="utf-8"><style>body{padding:20px;background:#30283a;font:15px system-ui}main{max-width:780px;margin:0 auto;container-type:inline-size}input,textarea,select,button{font:inherit;box-sizing:border-box} ${css}</style><main>${overview}</main>`);
        }
    } finally {delete globalThis.game;}
});

test("tracker-linked timer holds prior marks but no longer exposes or evaluates its timer", () => {
    const prior=[row("t","timer",4,4,"Evacuation")];
    const linked=editChallengeRow(prior,"t",{kind:"timer",label:"Evacuation",useSceneTracker:true,trackerNote:"At Yellow"});
    assert.equal(linked[0].count,4);
    assert.equal(linked[0].checked,4);
    assert.equal(linked[0].useSceneTracker,true);
    assert.equal(linked[0].trackerNote,"At Yellow");
    assert.equal(toggleChallengeMark(linked,"t",1),null);
    assert.equal(challengeResolutionState({resolutionRows:linked}),"In Progress");
    assert.equal(challengeResolutionState({resolutionRows:prior}),"Timer Complete");
    const restored=editChallengeRow(linked,"t",{kind:"timer",count:4,useSceneTracker:false});
    assert.equal(challengeResolutionState({resolutionRows:restored}),"Timer Complete");
});

test("row editor only submits checkboxes for ordinary timers and success rows", () => {
    const node=(initial={})=>{
        const label={hidden:false};
        return {...initial,disabled:false,events:{},closest:()=>label,
            addEventListener(event,listener){this.events[event]=listener;}};
    };
    const kind=node({value:"success"}), tracker=node({checked:true}), count=node(), note=node();
    const controls={'select[name="kind"]':kind,'input[name="useSceneTracker"]':tracker,
        'input[name="count"]':count,'textarea[name="trackerNote"]':note};
    bindChallengeRowEditor({querySelector:selector=>controls[selector]});
    assert.deepEqual([tracker.disabled,count.disabled,note.disabled],[true,false,true]);
    kind.value="timer";kind.events.change();
    assert.deepEqual([tracker.disabled,count.disabled,note.disabled],[false,true,false]);
    tracker.checked=false;tracker.events.change();
    assert.deepEqual([tracker.disabled,count.disabled,note.disabled],[false,false,true]);
    kind.value="or";kind.events.change();
    assert.deepEqual([tracker.disabled,count.disabled,note.disabled],[true,true,true]);
});
test("Foundry type data preserves tracker mode, notes, and legacy text", {
    skip:!process.env.FOUNDRY_APP_ROOT
},async()=>{
    const {createDataModels}=await import("../module/data/models.js");
    const {pathToFileURL}=await import("node:url");
    const fw=await import(pathToFileURL(join(process.env.FOUNDRY_APP_ROOT,"common/server.mjs")));
    const {challenge}=createDataModels(fw).Actor;
    const raw={oneSuccessPerRound:true,twists:"Older note",
        resolutionRows:[{...row("timed","timer",3,2),useSceneTracker:true,trackerNote:"When Yellow begins"},row("s","success",2,1)]};
    const model=new challenge(raw,{strict:true});
    const saved=model.toObject();
    assert.equal(saved.oneSuccessPerRound,true);
    assert.equal(saved.twists,"Older note");
    assert.equal(saved.resolutionRows[0].useSceneTracker,true);
    assert.equal(saved.resolutionRows[0].trackerNote,"When Yellow begins");
    assert.equal(saved.resolutionRows[1].useSceneTracker,false);
});
