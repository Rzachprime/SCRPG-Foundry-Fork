
export const VILLAIN_STEPS = Object.freeze([
    {id:"concept",title:"Concept",ref:"p. 208",note:"Decide what the villain wants and how they threaten the heroes."},
    {id:"approach",title:"Approach",ref:"pp. 208–219",kind:"villainApproach",note:"Choose an Approach for base Health, Powers, Qualities, and its ability choices. Assign the listed dice and give the villain a roleplaying Quality."},
    {id:"archetype",title:"Archetype",ref:"pp. 220–234",kind:"villainArchetype",note:"Choose an Archetype for the villain’s Status Basis, Status Dice, Health adjustment, and its ability choices. Use the book to determine when each Status Die applies."},
    {id:"upgrades",title:"Upgrades",ref:"pp. 235–238",kind:"Upgrade",note:"A villain can work without upgrades. If you add upgrades, check each one’s requirements, effects, and Health adjustment in the book."},
    {id:"mastery",title:"Villainous Mastery",ref:"p. 238",kind:"Mastery",note:"If the villain has upgrades, choose a Villainous Mastery. Check the conditions for its special Overcome in the book."},
    {id:"health",title:"Health",ref:"p. 239",note:"Add Approach Health, the Archetype adjustment, five Health per hero, and the total Health from upgrades."},
    {id:"finish",title:"Finishing Touches",ref:"p. 239",note:"Give the villain a distinctive look and motivations. Use the Dossier for the rest of their history, connections, resources, and tactics."}
]);

/* Die sizes from the Core Rulebook Approach quick reference, pp. 208–209.
   Each row keeps assignment dice separate from the extra roleplaying Quality. */
export const CORE_APPROACH_DICE = Object.freeze({
    adaptive:      [[10,8,8,6],[10,8,8]],
    ancient:       [[12,10,10,8],[12,12,10,8]],
    bully:         [[10,8,8],[8,8]],
    creator:       [[10,8,8,6],[10,8,8,8]],
    dampening:     [[10,8,8],[10,8,8]],
    disruptive:    [[10,10,8,8],[10,8,8]],
    focused:       [[12,8],[10,8]],
    generalist:    [[10,8,8,6],[10,8,6]],
    leech:         [[10,8,6],[8,8,8]],
    mastermind:    [[12,10,10],[10,8,8,8,8]],
    ninja:         [[10,10,8,8,6],[10,10,8,8]],
    overpowered:   [[12,10,10],[8,6]],
    prideful:      [[10,10,10,8],[10,10,8,8]],
    relentless:    [[10,8,6],[10,8,6]],
    skilled:       [[10,8,6],[10,10,8,8,8]],
    specialized:   [[10,8],[12,8]],
    tactician:     [[8,8,6,6],[10,8,6]],
    underpowered:  [[8,6,6,6],[10,8,6]]
});

export const CORE_UPGRADE_HEALTH = Object.freeze({
    "mook squad":0, "hardier minions":5, "group fighter":20, "villainous vehicle":15,
    "power upgrade":20, "quality upgrade":20, "defense shield":0,
    "calming aura":10, "power dampening field":10, "brainwashing zone":10
});
