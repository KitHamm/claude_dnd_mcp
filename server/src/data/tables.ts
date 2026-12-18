/*
 * Shipped starter random tables. A campaign can add to them or replace them (dm_set_table).
 * Entries are prompts for the DM to make specific, not finished scenes.
 */

export type ShippedTable = { description: string; entries: string[] };

export const TABLES: Record<string, ShippedTable> = {
  road_encounters: {
    description: "Things met on a road or track: mixed danger, trade and oddity.",
    entries: [
      "A carter with a broken axle and a very short temper",
      "Two travellers arguing over which fork is right, both with confidence",
      "A patrol of local guards, bored and looking for a reason",
      "A pedlar with an odd mix of goods and an odder mix of rumours",
      "Fresh wolf tracks crossing the road, and something dragged",
      "A child sitting alone on a milestone, claiming to be waiting for someone",
      "Pilgrims singing badly in a language only one of them understands",
      "A toll-keeper demanding payment for a road nobody owns",
      "A dead horse by the verge, saddle still on, no rider in sight",
      "A messenger riding hard who will not stop for questions",
      "Drovers moving a flock that blocks the way for an hour",
      "A hedge-priest offering a blessing for a price, or a lecture for free",
      "Bandits who are clearly farmers in their first season of it",
      "A burnt-out wagon, the goods looted but one crate left behind",
      "A fellow traveller walking the same way who seems to know too much about the party",
      "Nothing at all: a long, quiet, uneventful stretch with a good view",
    ],
  },
  weather_spring: {
    description: "Spring weather.",
    entries: ["Soft rain all morning, clearing to sun", "Cold bright wind with scudding cloud", "Heavy mist that hangs in the low ground until noon", "A warm day that turns to hail without warning", "Steady drizzle and mud to the ankles", "Clear, crisp, with a late frost at dawn"],
  },
  weather_summer: {
    description: "Summer weather.",
    entries: ["Hot, still and heavy, thunder building in the afternoon", "Bright and breezy, a perfect day for travel", "Long golden evening after a dry day", "Sudden violent storm that passes within the hour", "Humid haze, flies, short tempers", "Warm night with a sky full of stars"],
  },
  weather_autumn: {
    description: "Autumn weather.",
    entries: ["Bright and cold with a brisk wind", "Low cloud and persistent drizzle", "Fog at dawn, burning off by midday", "A raw north wind with a smell of snow far off", "Still, golden light, leaves falling without a breath of wind", "Rain in sheets, gutters running", "A hard frost, ice at the puddles", "Grey and flat all day, no shadows"],
  },
  weather_winter: {
    description: "Winter weather.",
    entries: ["Bitter clear cold, breath hanging in the air", "Snow falling thick and quiet", "Freezing rain that glazes everything", "Wind that finds every gap in clothing", "A thaw: dripping eaves and sucking mud", "Dark by mid-afternoon under heavy cloud"],
  },
  tavern_talk: {
    description: "Overheard talk in a common room: colour, not plot.",
    entries: [
      "Two old men settling a forty-year argument about a missing ox",
      "A fiddler tuning for ten minutes and pleasing nobody",
      "A heated debate over whether the new tax applies to geese",
      "Someone's loud account of a fish that was certainly this big",
      "A woman quietly selling mended boots from under her cloak",
      "Dice rattling in the corner and an ongoing complaint about cheating",
      "The landlord refusing credit to a regular, loudly, for the third time this week",
      "A young man trying to impress a table of strangers and failing",
      "A dog that has learned to steal from the pot-boy and is working at it",
      "An argument over the rights of a boundary stone",
      "Gossip about a wedding that may not happen",
      "A travelling tale-teller who has run out of tales and is repeating one",
    ],
  },
  npc_quirks: {
    description: "Manner and habit to give an NPC.",
    entries: ["Never finishes a sentence", "Speaks very slowly and loudly to everyone", "Collects small stones and offers them as gifts", "Always cheerful, which makes it unsettling", "Laughs a beat late at everything", "Counts things under their breath", "Won't sit with their back to a door", "Calls everyone by the wrong name, on purpose", "Hums while thinking", "Constantly mends something", "Sniffs every drink before tasting", "Terrible liar and aware of it", "Swears creatively and with enormous dignity", "Looks at your hands, not your face", "Quotes proverbs, usually wrongly"],
  },
  npc_looks: {
    description: "A distinguishing feature to make an NPC memorable.",
    entries: ["A missing fingertip", "An old burn scar up one forearm", "Unusually pale eyes", "Hair cut very short and very unevenly", "A gold tooth", "Ink-stained fingers", "A pronounced limp they hide badly", "Enormous, carefully tended whiskers", "Mismatched boots", "A thick wool scarf in all weathers", "A crooked nose broken more than once", "Tattoos of tiny boats along the wrist", "Very tall and stooped about it", "Hands rough as bark", "A birthmark like a thumbprint on the cheek"],
  },
  complications: {
    description: "A small complication to add when a task or journey goes smoothly.",
    entries: ["It takes longer than expected: an extra half day", "A tool or item breaks at a bad moment", "Someone is watching from a distance", "The weather turns", "A bystander makes it their business", "A debt or promise surfaces at the wrong time", "The way is blocked and the detour is awkward", "A supply runs short sooner than planned", "An animal is spooked or hurt", "A local custom is accidentally broken", "A rumour has got ahead of the party", "A small injury: a twisted ankle, a bad cut"],
  },
  small_finds: {
    description: "Minor discoveries and small loot.",
    entries: ["A tarnished silver spoon with initials", "A child's carved wooden toy", "Half a map in someone else's hand", "A flask of surprisingly good brandy", "Three copper coins in an unusual mint", "A knotted cord whose meaning is unclear", "A fisherman's lucky charm", "A letter, unsent, water-stained", "A well-made knife with a broken sheath", "A pouch of dried herbs, half medicinal", "A key with no obvious lock", "A pressed flower in a book of prayers"],
  },
  hooks: {
    description: "Small side-job and favour hooks, unrelated to the main plot.",
    entries: ["A widow needs a boundary dispute witnessed", "A ferryman's boat has been stolen and he wants it quietly back", "A farmer's flock is being thinned by something that is not wolves", "A bell-founder needs a delivery escorted across bad road", "Two families are feuding and each wants an outsider to judge", "A traveller owes a debt and begs help paying it", "A shrine's offerings keep vanishing", "A hunter asks the party to find his lost dog, and why he lost it", "A child swears they saw something in the old mill", "A miller wants a rival's weights checked", "An old soldier asks that a letter be carried to a name he won't explain", "The village needs someone to clear a blocked culvert before the rains"],
  },
  rumours_mundane: {
    description: "Local gossip with no connection to the main plot.",
    entries: ["The miller's wife has gone to her sister's, supposedly", "The harvest will be late this year, say those who know", "A new priest is coming and nobody likes the sound of him", "The ford has changed course again", "Someone has been seen digging by the old wall at night", "A pedlar swears the next town has a two-headed calf", "The lord's steward is cheating on the tithes, everyone knows", "The well at the crossroads has gone sour", "A wedding is being planned for a girl who hasn't been asked", "Wolves have been bold this winter", "The ferryman won't cross after dark and won't say why", "The innkeeper's recipe for ale is a family secret, and awful"],
  },
};
