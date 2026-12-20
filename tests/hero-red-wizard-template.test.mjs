import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {join} from "node:path";
import {test} from "node:test";

const root=process.env.FOUNDRY_APP_ROOT;

test("Red options open one category preview with source-keyed Apply and copy-keyed remove controls",{skip:!root},async()=>{
    const hb=createRequire(join(root,"package.json"))("handlebars").create();
    const source=await readFile(new URL("../templates/apps/hero-creation.hbs",import.meta.url),"utf8");
    const render=hb.compile(source);
    const uuid="Compendium.scrpg.library.Item.PowerSurge";
    const owned=[{id:"first-copy",name:"Power Surge"},{id:"second-copy",name:"Renamed Power Surge"}];
    const detail={uuid,name:"Power Surge",description:"<p>Choose an ally.</p>",ref:"Example p. 7",owned};
    const first={category:"Damage",entries:[{uuid,name:"Power Surge",active:true,owned}],detail};
    const second={category:"Utility",entries:[{uuid:"Item.Utility01",name:"Open Door",custom:true}],detail:null};
    const html=render({red:true,redGroups:[first,second]});
    assert.equal((html.match(/data-creation-red-preview/g)??[]).length,1);
    assert.match(html,/Damage[\s\S]+aria-expanded="true"[\s\S]+Power Surge[\s\S]+Power Surge preview[\s\S]+<p>Choose an ally\.<\/p>[\s\S]+Utility[\s\S]+Open Door/);
    assert.match(html,/data-action="applyRed" data-creation-uuid="Compendium\.scrpg\.library\.Item\.PowerSurge"/);
    assert.match(html,/data-action="removeRed" data-creation-owned-id="first-copy" data-creation-uuid="Compendium\.scrpg\.library\.Item\.PowerSurge"/);
    assert.match(html,/data-action="removeRed" data-creation-owned-id="second-copy"/);
    assert.match(html,/hidden data-red-owned-count="2"/);
    assert.doesNotMatch(html,/type="checkbox"|Add Selected/);
    assert.doesNotMatch(render({red:true,redGroups:[{...first,detail:null}]}),/data-action="applyRed"|data-action="removeRed"/);
    assert.match(render({hasAbilityRows:true,abilityGroups:[{category:"Green",entries:[{uuid:"GreenOne",name:"Spark",actionType:"A"}]}]}),/type="checkbox" data-creation-ability value="GreenOne"[\s\S]+Add Selected/);
});
