/*
 * The shipped starter library of names. Campaigns add to it (add_names); they never edit it.
 * Given and family names are lists. Place and tavern names are assembled from parts, so a short list
 * gives hundreds of distinct names. Names are chosen to be plausible and to avoid the stock fantasy
 * favourites, which is the point: variety from outside the DM's habits.
 */

export type Culture = {
  description: string;
  male: string[];
  female: string[];
  family: string[];
  placePrefixes: string[];
  placeSuffixes: string[];
};

export const CULTURES: Record<string, Culture> = {
  norse: {
    description: "Old Norse-leaning: coastal, seafaring, hard country.",
    male: ["Arnbjorn", "Asgeir", "Bard", "Bersi", "Dag", "Eirik", "Eyvind", "Finnr", "Geir", "Gudmund", "Halvard", "Hrolf", "Ingvar", "Jorund", "Knut", "Kolbein", "Leif", "Orm", "Ottar", "Ragnvald", "Sigtrygg", "Ulf", "Vebjorn", "Yngvar"],
    female: ["Aslaug", "Asa", "Bergljot", "Borghild", "Dagny", "Eydis", "Freydis", "Gerd", "Gudrun", "Halla", "Hildr", "Ingrid", "Jorunn", "Katla", "Ljot", "Ragna", "Ragnhild", "Sigrun", "Signy", "Thora", "Unn", "Vigdis"],
    family: ["Ironbrow", "Saltbeard", "Stonehand", "Hallsson", "Haraldsen", "Fjordson", "Longhand", "Redmane", "Greyvik", "Oarbreaker", "Windgate", "Boneknit", "Stormshield", "Tidewatcher", "Ravenscar", "Nettleford", "Gullsson", "Skarsgard"],
    placePrefixes: ["Ulf", "Sand", "Stor", "Hav", "Fjell", "Kirk", "Nes", "Vik", "Holm", "Grim", "Brekk", "Skog"],
    placeSuffixes: ["vik", "by", "ness", "holm", "fjord", "dal", "stead", "haven"],
  },
  english: {
    description: "Rural medieval English: villages, fields, guilds and trades.",
    male: ["Alwin", "Aubrey", "Colin", "Cuthbert", "Dunstan", "Edmund", "Giles", "Hamo", "Hob", "Hugh", "Jory", "Lambert", "Nicol", "Osmund", "Piers", "Ranulf", "Rob", "Simkin", "Stephen", "Thurstan", "Tobias", "Walter", "Wulfric"],
    female: ["Agnes", "Alys", "Annot", "Beatrix", "Bridget", "Cecily", "Constance", "Dionisia", "Edith", "Elinor", "Emmot", "Gillian", "Isolda", "Joan", "Lettice", "Margery", "Matilda", "Nesta", "Petronella", "Rohese", "Sabina", "Winifred"],
    family: ["Ashworth", "Bellman", "Cooper", "Dyer", "Fenner", "Gardener", "Hawkins", "Ingram", "Joiner", "Kemp", "Lowther", "Marlow", "Netherby", "Pickering", "Quill", "Ryder", "Skinner", "Tanner", "Underhill", "Vickers", "Wainwright", "Yardley"],
    placePrefixes: ["Ash", "Marsh", "Wick", "Thorn", "Brook", "Elm", "Cold", "Wether", "Stan", "Mill", "Fenn", "Oak"],
    placeSuffixes: ["ford", "by", "ton", "ley", "wick", "bridge", "field", "cross", "worth", "combe"],
  },
  celtic: {
    description: "Welsh and Gaelic-leaning: hills, bards and old kin-ties.",
    male: ["Aneirin", "Bran", "Cadoc", "Cai", "Dafydd", "Deiniol", "Elis", "Emrys", "Gethin", "Gwion", "Huw", "Idris", "Iolo", "Llew", "Madoc", "Meirion", "Owain", "Rhys", "Selyf", "Taliesin"],
    female: ["Angharad", "Branwen", "Cerys", "Dilys", "Eirlys", "Eluned", "Ffion", "Gwen", "Gwenllian", "Haf", "Heledd", "Lowri", "Mabli", "Mared", "Nest", "Nia", "Olwen", "Rhiannon", "Seren", "Tegwen"],
    family: ["ap Huw", "ap Rhys", "ap Dafydd", "ferch Madoc", "Gruffudd", "Penry", "Vaughan", "Pryce", "Bevan", "Gethin", "Pugh", "Powell", "Probert", "Llewelyn", "Cadwal", "Meredith"],
    placePrefixes: ["Aber", "Llan", "Pen", "Caer", "Tre", "Pont", "Nant", "Glyn", "Bryn", "Cwm"],
    placeSuffixes: ["wen", "fair", "mawr", "goch", "las", "ddu", "afon", "gwyn"],
  },
  romance: {
    description: "Southern, Occitan and Italian-leaning: walled towns, vineyards, trade.",
    male: ["Anselmo", "Bastien", "Corrado", "Davide", "Emeric", "Fabrizio", "Gaspard", "Honorat", "Ippolito", "Jacopo", "Lucan", "Matteo", "Nicolo", "Orlando", "Pascal", "Raimon", "Sandro", "Tomaso", "Umberto", "Vitale"],
    female: ["Adelina", "Azalais", "Beatrice", "Bruna", "Clemence", "Domenica", "Esclarmonde", "Fiametta", "Isabeau", "Jacquette", "Lucrezia", "Mirabel", "Noemi", "Oriane", "Perrine", "Rosalba", "Sibilla", "Tullia", "Violante"],
    family: ["Bellacqua", "Corvino", "Delmonte", "Fabregue", "Guilhem", "Lombardi", "Montclar", "Navarre", "Orsini", "Peyrol", "Rinaldi", "Sauvage", "Tessier", "Valmont", "Vidal"],
    placePrefixes: ["Mont", "Val", "Port", "Villa", "Castel", "Pont", "San", "Fonte", "Roca", "Bel"],
    placeSuffixes: ["clar", "bruno", "verde", "mare", "alba", "ferrat", "segur", "rosa"],
  },
  eastern: {
    description: "Slavic-leaning: forest, river towns, long winters.",
    male: ["Anton", "Bogdan", "Bohdan", "Boleslav", "Casimir", "Dmitri", "Dobrin", "Dragomir", "Emil", "Gleb", "Jaromir", "Kostya", "Lubomir", "Mirko", "Nikola", "Radomir", "Stanimir", "Tihomir", "Yaroslav", "Zoran"],
    female: ["Anya", "Bozena", "Dara", "Elzbieta", "Galina", "Hanna", "Irina", "Jarmila", "Katya", "Ludmila", "Milena", "Nadia", "Olga", "Petra", "Radka", "Sasha", "Tamara", "Vesna", "Yelena", "Zora"],
    family: ["Brankov", "Chernak", "Dvorak", "Gorski", "Horvat", "Ivanek", "Jelen", "Kowal", "Lazar", "Mrozek", "Novak", "Orlov", "Petrik", "Rybak", "Sokol", "Vesely", "Wolk", "Zajac"],
    placePrefixes: ["Zel", "Bel", "Kras", "Vysh", "Mal", "Chern", "Stary", "Nov", "Gor", "Dub"],
    placeSuffixes: ["grad", "ov", "ice", "ka", "pol", "sk", "bor", "vo"],
  },
  invented: {
    description: "Made-up and not tied to any real culture: for other peoples, the strange, the old.",
    male: ["Dovrin", "Essik", "Fenwar", "Ketmar", "Lorren", "Miskal", "Nevrik", "Ostrem", "Pellan", "Quorin", "Rasken", "Sevrin", "Tamsil", "Ulmar", "Verrun", "Wendal", "Yorrick", "Zeld"],
    female: ["Ashvi", "Belisa", "Dessa", "Ennis", "Fenna", "Gisla", "Hennet", "Isseth", "Jessamy", "Kelda", "Lisbet", "Maren", "Nolwen", "Orsa", "Perrin", "Quilla", "Rhosyn", "Sunnet"],
    family: ["Arrowood", "Blackwell", "Crowfoot", "Dunmore", "Eastlake", "Farrow", "Greaves", "Harrowgate", "Inchmere", "Jessup", "Kestrel", "Lorimer", "Mossop", "Nightingale", "Oldacre", "Pennywhistle"],
    placePrefixes: ["Ar", "Ber", "Cor", "Dun", "Esh", "Fal", "Gar", "Hel", "Ist", "Kel"],
    placeSuffixes: ["mere", "wynd", "hold", "rest", "fall", "marsh", "reach", "moor"],
  },
};

/** Taverns and inns, for any culture: "The Drowned Heron", "The Plough and Pigeon". */
export const TAVERN_ADJECTIVES = ["Drowned", "Gilded", "Sleeping", "Crooked", "Salted", "Laughing", "Rusty", "Weeping", "Hungry", "Thirsty", "Patient", "Last", "Third", "Green", "Grey", "Wandering", "Broken", "Humble", "Merry", "Fat"];
export const TAVERN_NOUNS = ["Heron", "Anchor", "Lantern", "Plough", "Pigeon", "Stag", "Goose", "Cartwheel", "Kettle", "Bell", "Ladder", "Ferryman", "Mermaid", "Net", "Barrel", "Hound", "Crown", "Sparrow", "Miller", "Gannet"];
