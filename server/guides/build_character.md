---
description: Creating the player's character through a short interview, then saving the sheet.
---
# Building a character

Ask one or two things at a time, not a form. Offer a few short options when the player is unsure. Standard 5e, level 1 unless they say otherwise.

1. **Concept**: what kind of person, and what they do (class). Then race and background.
2. **Name, look and manner**: name, a few lines of appearance, and how they carry themselves. If the player wants name ideas, offer a few from `suggest_names` for a culture that suits their background.
3. **Who they are**: what they want, what they fear, who they love or owe. Pull a hook for the story out of this, but do not tell the player what it will be.
4. **Numbers**: ability scores (standard array 15, 14, 13, 12, 10, 8 or rolled, the player's choice, with the player rolling any dice), then work out HP, AC, speed, proficiencies, skills, saves and starting gear. Show the result briefly and let them adjust it.

The player will not keep a sheet or learn the numbers, so you are the keeper of them. Store everything the DM needs to name a bonus without working it out again: ability scores, `proficiency_bonus`, `saves` and `skills` as **totals** (for example `saves: "STR +4, DEX +5"`, `skills: "Stealth +5, Perception +3"`), and any expertise or conditional bonuses. `session_start` then shows their modifiers and proficiencies every session.

Save with `upsert_character`: name, class_name, level, race, background, alignment, abilities, hp_current, hp_max, armor_class, speed, proficiencies (such as saves, skills, proficiency bonus), features, backstory, appearance, personality, `inventory_add` for gear, and `resources` for spell slots, hit dice and gold.

Companions (people who travel with the player and are run by you) use the same tool with `is_companion: true`. Keep them lighter: name, role, HP, AC and a few features.

Keep the sheet current as you play: HP after fights, items gained and lost (`inventory_add` / `inventory_remove`), spell slots used and recovered (`resources`), level-ups. `session_start` shows the party's current status.

To change something the player describes differently later, `upsert_character` with the corrected field. Only the fields you pass change.
