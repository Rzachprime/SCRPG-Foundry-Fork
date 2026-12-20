import {NPC_COMBAT_MODIFIER_DEFAULTS} from "../npcs/combat-modifiers.js";

// Document defaults carried forward from the legacy template.json.
// Keys intentionally match the persisted Hero, NPC, and Item fields.
export const MODEL_DEFAULTS = {
    "Actor": {
        "hero": {
            "alias": "",
            "archetype": "",
            "wounds": {
                "value": 0,
                "max": 0
            },
            "mode": "main",
            "modName": "",
            "firstDie": "d4",
            "secondDie": "d4",
            "thirdDie": "d4",
            "firstDieName": "N/A",
            "secondDieName": "N/A",
            "thirdDieName": "N/A",
            "firstPrinciple": {
                "name": "",
                "roleplaying": "",
                "minorTwist": "",
                "majorTwist": ""
            },
            "secondPrinciple": {
                "name": "",
                "roleplaying": "",
                "minorTwist": "",
                "majorTwist": ""
            },
            "backIssues": {
                "one": "",
                "two": "",
                "three": "",
                "four": "",
                "five": "",
                "six": ""
            },
            "collections": {
                "one": "",
                "two": "",
                "three": "",
                "four": "",
                "five": "",
                "six": ""
            },
            "collectionPages": [],
            "collectionsUsed": {
                "one": false,
                "two": false,
                "three": false,
                "four": false,
                "five": false,
                "six": false
            },
            "heroPoints": {
                "unspent": 0,
                "game": {
                    "one": false,
                    "two": false,
                    "three": false,
                    "four": false,
                    "five": false
                },
                "one": {
                    "one": false,
                    "two": false,
                    "three": false,
                    "four": false
                },
                "two": {
                    "one": false,
                    "two": false,
                    "three": false,
                    "four": false
                },
                "three": {
                    "one": false,
                    "two": false,
                    "three": false,
                    "four": false
                },
                "four": {
                    "one": false,
                    "two": false,
                    "three": false,
                    "four": false
                }
            },
            "ascendingDamage": false,
            "gender": "",
            "age": "",
            "height": "",
            "eyes": "",
            "hair": "",
            "skin": "",
            "build": "",
            "costume": "",
            "background": "",
            "powerSource": "",
            "personality": "",
            "health": {
                "greenLow": 0,
                "yellowHigh": 0,
                "yellowLow": 0,
                "redHigh": 0,
                "redLow": 1
            },
            "statusDie": {
                "green": "d8",
                "yellow": "d8",
                "red": "d8",
                "civilianGreen": "d8",
                "civilianYellow": "d8",
                "civilianRed": "d8"
            },
            "scene": "green",
            "out": "",
            "modeName": {
                "main": "",
                "green1": "",
                "green2": "",
                "yellow1": "",
                "yellow2": "",
                "red1": ""
            },
            "modeDescription": {
                "main": "",
                "green1": "",
                "green2": "",
                "yellow1": "",
                "yellow2": "",
                "red1": ""
            },
            "modeDisplayed": {
                "main": false,
                "green1": false,
                "green2": false,
                "yellow1": false,
                "yellow2": false,
                "red1": false
            },
            "modular": false,
            "powerlessMode": false,
            "formchanger": false,
            "divided": false,
            "dividedPsyche": false,
            "dividedStatus": false,
            "civilianMode": false,
            "poweredMode": false,
            "persistent": false,
            "exclusive": false,
            "powerless": false
        },
        "villain": {
            "alias": "",
            "archetype": "",
            "wounds": {
                "value": 0,
                "max": 0
            },
            "mode": "main",
            "modName": "",
            "firstDie": "d4",
            "secondDie": "d4",
            "thirdDie": "d4",
            "firstDieName": "N/A",
            "secondDieName": "N/A",
            "thirdDieName": "N/A",
            "approach": "",
            "notes": "",
            "dossier": {
                "biography": "",
                "motivations": "",
                "lairs": "",
                "typicalMinions": "",
                "tactics": "",
                "appearance": "",
                "connections": ""
            },
            "statusBasis": "",
            "statusRowId": "",
            "statusSource": "",
            "healthStatusDice": { "green": "d8", "yellow": "d8", "red": "d8" },
            "ascendingDamage": false,
            "powerRowId": "",
            "qualityRowId": "",
            "manualStatusDie": "d4",
            "villainBuild": {
                "approachHealth": 0,
                "archetypeHealth": 0,
                "heroCount": 4,
                "upgradeHealth": 0
            }
        },
        "environment": {
            "firstDie": "d4",
            "secondDie": "d4",
            "thirdDie": "d4",
            "firstDieName": "N/A",
            "secondDieName": "N/A",
            "thirdDieName": "N/A",
            "description": ""
        },
        "scene": {
            "difficulty": "easy",
            "heroCount": 4,
            "description": "",
            "encounterLinks": [],
            "activeInitiativeId": "",
            "initiativeStarted": false,
            "advancedDoomsdayIds": [],
            "twistLog": [],
            "greenSpace": {
                "setting": 2,
                "current": 0
            },
            "yellowSpace": {
                "setting": 4,
                "current": 0
            },
            "redSpace": {
                "setting": 2,
                "current": 0
            },
            "options": true
        },
        "challenge": {
            "difficulty": "easy",
            "objective": "",
            "description": "",
            "requiredSuccesses": 1,
            "successes": 0,
            "complication": "",
            "consequences": "",
            "challengeType": "easy",
            "resolutionRows": [],
            "oneSuccessPerRound": false,
            "outcome": "",
            "trigger": "",
            "twists": "",
            "nextChallengeUuid": "",
            "visualization": "",
            "twistLog": []
        },
        "twist": {
            "category": "scene",
            "severity": "minor",
            "description": "",
            "effect": ""
        },
        "adventure": {
            "summary": "",
            "encounterLinks": [],
            "journalUuid": "",
            "twistLog": []
        },
        "minion": {
            "groups": "1",
            "groupName": {
                "one": "Group 1",
                "two": "Group 2",
                "three": "Group 3",
                "four": "Group 4",
                "five": "Group 5",
                "six": "Group 6",
                "seven": "Group 7",
                "eight": "Group 8",
                "nine": "Group 9",
                "ten": "Group 10"
            },
            "typicalDie": {
                "one": "d4",
                "two": "d4",
                "three": "d4",
                "four": "d4",
                "five": "d4",
                "six": "d4",
                "seven": "d4",
                "eight": "d4",
                "nine": "d4",
                "ten": "d4"
            }
        },
        "lieutenant": {
            "combatModifiers": NPC_COMBAT_MODIFIER_DEFAULTS,
            "alias": "",
            "description": "",
            "dieType": "d8",
            "knockedOut": false,
            "notes": "",
            "saveModifier": 0
        },
        "singleMinion": {
            "combatModifiers": NPC_COMBAT_MODIFIER_DEFAULTS,
            "alias": "",
            "description": "",
            "dieType": "d6",
            "knockedOut": false,
            "saveModifier": 0,
            "commandedAction": "",
            "notes": ""
        },
        "sidekick": {
            "combatModifiers": NPC_COMBAT_MODIFIER_DEFAULTS,
            "heroUuid": "",
            "alias": "",
            "appearance": "",
            "description": "",
            "startingDie": "d6",
            "dieType": "d6",
            "active": false,
            "knockedOut": false,
            "saveModifier": 0,
            "notes": ""
        },
        "summon": {
            "alias": "",
            "description": "",
            "dieType": "d6",
            "knockedOut": false,
            "saveModifier": 0,
            "commandedAction": "Attack",
            "notes": "",
            "summonerId": "",
            "summonOrigin": "",
            "turnTiming": "summoner-start",
            "durationMode": "scene",
            "durationNotes": "",
            "dismissed": false
        },
        "summonsRoster": {"summonUuids": []},
        "minionGroup": {
            "alias": "",
            "description": "",
            "dieType": "d6",
            "commandedAction": "",
            "saveModifier": 0,
            "notes": "",
            "defeatedCount": 0,
            "encounterMode": "",
            "memberCards": [],
            "encounterCount": 0,
            "encounterOnePerHero": false,
            "counts": {
                "d4": 0,
                "d6": 0,
                "d8": 0,
                "d10": 0,
                "d12": 0
            }
        }
    },
    "Item": {
        "power": {
            "dieType": "d4",
            "aux": "main",
            "selected": null,
            "description": ""
        },
        "quality": {
            "dieType": "d4",
            "selected": null,
            "description": ""
        },
        "ability": {
            "aux": "green",
            "icon": {
                "attack": false,
                "defend": false,
                "overcome": false,
                "hinder": false,
                "boost": false,
                "recover": false
            },
            "type": "A",
            "gameText": "",
            "traitBindings": []
        },
        "villainStatus": {
            "dieType": "d4",
            "selected": false,
            "description": ""
        },
        "environmentTwist": {
            "type": "greenminor",
            "description": ""
        },
        "heroMinion": {
            "dieType": "d4",
            "action": "attack",
            "form": "N/A",
            "group": 1
        },
        "minionForm": {
            "description": "",
            "bonus": "one",
            "group": 1
        },
        "mod": {
            "value": 1,
            "persistent": false,
            "exclusive": false,
            "named": true,
            "selected": false
        },
        "principles": {
            "roleplaying": "",
            "minorTwist": "",
            "majorTwist": ""
        },
        "backgrounds": {
            "description": ""
        },
        "powerSources": {
            "description": ""
        },
        "archetypes": {
            "description": ""
        },
        "personality": {
            "description": "",
            "out": "",
            "statusDie": {
                "green": "d8",
                "yellow": "d8",
                "red": "d8"
            }
        },
        "initiativeActor": {
            "acted": false,
            "challengeUuid": "",
            "actorUuid": ""
        },
        "villainApproach": {
            "description": "",
            "health": 0
        },
        "villainArchetype": {
            "description": "",
            "health": 0
        }
    }
};

// These rich-text paths are also declared in system.json for server sanitation.
export const HTML_PATHS = {
    "Actor": {
        "hero": [
            "costume",
            "out",
            "modeDescription.main",
            "modeDescription.green1",
            "modeDescription.green2",
            "modeDescription.yellow1",
            "modeDescription.yellow2",
            "modeDescription.red1",
            "firstPrinciple.roleplaying",
            "firstPrinciple.minorTwist",
            "firstPrinciple.majorTwist",
            "secondPrinciple.roleplaying",
            "secondPrinciple.minorTwist",
            "secondPrinciple.majorTwist"
        ],
        "villain": [
            "notes"
        ],
        "environment": [
            "description"
        ],
        "lieutenant": [
            "notes"
        ],
        "singleMinion": [
            "notes"
        ],
        "sidekick": ["notes"],
        "summon": [
            "notes"
        ],
        "summonsRoster": [],
        "minionGroup": [
            "notes"
        ]
    },
    "Item": {
        "power": [
            "description"
        ],
        "quality": [
            "description"
        ],
        "ability": [
            "gameText"
        ],
        "villainStatus": [
            "description"
        ],
        "environmentTwist": [
            "description"
        ],
        "minionForm": [
            "description"
        ],
        "principles": [
            "roleplaying",
            "minorTwist",
            "majorTwist"
        ],
        "backgrounds": [
            "description"
        ],
        "powerSources": [
            "description"
        ],
        "archetypes": [
            "description"
        ],
        "personality": [
            "description",
            "out"
        ],
        "villainApproach": [
            "description"
        ],
        "villainArchetype": [
            "description"
        ]
    }
};
