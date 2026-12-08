import type { DiscoveryRule, SearchSettings, Track, WatchCompany, TrackId } from "@/lib/types";

export const DEFAULT_TRACKS: Track[] = [
  {
    id: "fde",
    name: "Applied AI / Forward Deployed",
    resumeKey: "fde",
    titles: [
      "Forward Deployed Engineer",
      "Forward Deployed AI Engineer",
      "Applied AI Engineer",
      "Lead AI Engineer",
      "Staff AI Engineer",
      "Senior Machine Learning Engineer",
      "AI Solutions Engineer",
      "Agent Engineer",
    ],
  },
  {
    id: "ai_manager",
    name: "AI/ML leadership",
    resumeKey: "ai_manager",
    titles: [
      "AI Engineering Manager",
      "Manager AI",
      "Senior Manager AI",
      "Senior Manager Machine Learning",
      "Data Science Manager",
      "Senior Manager Data Science",
      "Director of AI",
      "Director Machine Learning",
      "AI Lead",
      "Head of Applied AI",
    ],
  },
  {
    id: "genai_architect",
    name: "GenAI architect at platforms",
    resumeKey: "fde",
    titles: ["Generative AI Architect", "AI Solutions Architect", "Customer Engineer AI ML", "AI Field CTO", "Principal AI Architect"],
  },
];

const rule = (n: number, keywords: string, place: string, extra: Partial<DiscoveryRule> = {}): DiscoveryRule => ({
  id: `r${n}`, n, keywords, place, postedWithinDays: 14, easyApplyOnly: false, sources: { linkedin: true, indeed: true }, maxResults: 15, enabled: true, ...extra,
});

/**
 * Starting discovery rules: the core titles of both tracks, remote across the US and around Dallas-Fort Worth.
 * At 15 LinkedIn results each, a daily run costs at most about $0.30 on LinkedIn and under $0.05 on Indeed.
 */
export const DEFAULT_RULES: DiscoveryRule[] = [
  rule(1, "Forward Deployed Engineer", "remote_us"),
  rule(2, "Forward Deployed Engineer", "dfw"),
  rule(3, "Applied AI Engineer", "remote_us"),
  rule(4, "AI Engineering Manager", "remote_us"),
  rule(5, "AI Engineering Manager", "dfw"),
  rule(6, "Machine Learning Manager", "remote_us"),
  rule(7, "Data Science Manager", "dfw"),
  rule(8, "AI Solutions Architect", "remote_us"),
  // LinkedIn only, Easy Apply only: every job these find is known to be Easy Apply.
  rule(9, "Forward Deployed Engineer", "remote_us", { easyApplyOnly: true, maxResults: 50, sources: { linkedin: true, indeed: false } }),
  rule(10, "AI Engineering Manager", "remote_us", { easyApplyOnly: true, maxResults: 50, sources: { linkedin: true, indeed: false } }),
  rule(11, "Applied AI Engineer", "remote_us", { easyApplyOnly: true, maxResults: 50, sources: { linkedin: true, indeed: false } }),
  rule(12, "Machine Learning Manager", "remote_us", { easyApplyOnly: true, maxResults: 50, sources: { linkedin: true, indeed: false } }),
  rule(13, "AI Solutions Architect", "remote_us", { easyApplyOnly: true, maxResults: 50, sources: { linkedin: true, indeed: false } }),
  rule(14, "AI Manager", "remote_us", { easyApplyOnly: true, maxResults: 50, sources: { linkedin: true, indeed: false } }),
];

export const DEFAULT_SETTINGS: SearchSettings = {
  tracks: DEFAULT_TRACKS,
  includeKeywords: ["llm", "genai", "generative ai", "agentic", "machine learning", "ai platform", "mlops", "llmops"],
  excludeTitleKeywords: ["sales development", "recruiter", "intern", "phd resident", "clearance"],
  locations: ["Dallas", "Plano", "Irving", "Frisco", "Fort Worth", "Richardson", "Addison", "Westlake", "Las Colinas", "Texas"],
  allowRemote: true,
  remoteCountry: "United States",
  maxPostingAgeDays: 14,
  blockedCompanies: [],
  scoreThreshold: 55,
  autoApproveThreshold: null,
  cadenceHours: 3,
  maxScoresPerScan: 400,
  discoveryRules: DEFAULT_RULES,
  autoScan: true,
  linkedinJobsEveryHours: 24,
  linkedinJobsMaxResults: 150,
  linkedinEasyApplyOnly: false,
  linkedinPostedWithinHours: 0,
  applicationAnswers: {},
  apifyMonthlyBudgetUsd: 10,
  linkedinPostsPerScan: 100,
  scanStartHour: 6,
  scanEndHour: 21,
  scanTimeZone: "America/Chicago",
  linkedinPostQueries: [
    'hiring "forward deployed"', "hiring FDE AI", 'hiring "AI engineering manager"', 'hiring "head of AI"',
    'hiring "machine learning manager"', 'hiring "director of AI"', 'hiring "AI lead"', 'hiring "staff AI engineer"',
    'hiring "applied AI"', 'hiring "GenAI architect"', 'hiring "AI solutions architect"', '"hiring" "LLM" manager',
  ],
  sources: {
    greenhouse: true,
    lever: true,
    ashby: true,
    career_pages: true,
    linkedin_jobs: true,
    linkedin_posts: false,
    indeed: true,
    workday: true,
    smartrecruiters: true,
  },
  dailyApplyCap: 25,
  monthlyBudgetUsd: 40,
};

type Seed = [name: string, ats: WatchCompany["ats"], slug: string, tracks: TrackId[]];
const F: TrackId[] = ["fde"], M: TrackId[] = ["ai_manager"], A: TrackId[] = ["genai_architect"];
const FA: TrackId[] = ["fde", "genai_architect"], MA: TrackId[] = ["ai_manager", "genai_architect"], ALL: TrackId[] = ["fde", "ai_manager", "genai_architect"];

/**
 * Seed watchlist. Greenhouse/Lever/Ashby slugs use the free public feeds; "other" entries
 * are company domains resolved by the Apify career-page actor. The scan logs any slug that
 * fails so it can be fixed from the portal, and the Role Strategist proposes additions weekly.
 */
const SEEDS: Seed[] = [
  // AI labs and applied-AI startups (FDE / applied AI)
  ["Anthropic", "greenhouse", "anthropic", F], ["OpenAI", "ashby", "openai", F], ["Scale AI", "greenhouse", "scaleai", F],
  ["Databricks", "greenhouse", "databricks", ALL], ["Cohere", "ashby", "cohere", F], ["Sierra", "ashby", "sierra", F],
  ["Decagon", "ashby", "decagon", F], ["Harvey", "ashby", "harvey", F], ["Writer", "ashby", "writer", F],
  ["Hebbia", "other", "hebbia.com", F], ["Glean", "greenhouse", "gleanwork", F], ["Palantir", "lever", "palantir", F],
  ["Mistral AI", "other", "mistral.ai", F], ["Perplexity", "ashby", "perplexity", F], ["ElevenLabs", "ashby", "elevenlabs", F],
  ["Cursor (Anysphere)", "other", "cursor.com", F], ["Cognition", "ashby", "cognition", F], ["LangChain", "ashby", "langchain", F],
  ["Weights & Biases", "other", "wandb.ai", F], ["Hugging Face", "other", "huggingface.co", F], ["Together AI", "greenhouse", "togetherai", F],
  ["Fireworks AI", "other", "fireworks.ai", F], ["Modal", "ashby", "modal", F], ["Baseten", "ashby", "baseten", F],
  ["Replit", "ashby", "replit", F], ["Vercel", "greenhouse", "vercel", F], ["Notion", "ashby", "notion", F],
  ["Ramp", "ashby", "ramp", F], ["Rippling", "other", "rippling.com", F], ["Retool", "other", "retool.com", F],
  ["Abridge", "ashby", "abridge", F], ["Ambience Healthcare", "ashby", "ambiencehealthcare", F], ["Hippocratic AI", "other", "hippocraticai.com", F],
  ["Moveworks", "other", "moveworks.com", F], ["Typeface", "other", "typeface.ai", F], ["Cresta", "greenhouse", "cresta", F],
  ["Observe.AI", "other", "observe.ai", F], ["Arize AI", "ashby", "arize", F], ["Pinecone", "ashby", "pinecone", F],
  ["Weaviate", "other", "weaviate.io", F], ["Snorkel AI", "greenhouse", "snorkelai", F], ["Labelbox", "other", "labelbox.com", F],
  ["Adept", "other", "adept.ai", F], ["Character.AI", "ashby", "character", F], ["Runway", "ashby", "runway", F],
  ["Contextual AI", "other", "contextual.ai", F], ["Galileo", "other", "rungalileo.io", F], ["Unstructured", "other", "unstructured.io", F],
  ["Instabase", "other", "instabase.com", F], ["Eightfold AI", "other", "eightfold.ai", F], ["C3 AI", "other", "c3.ai", FA],
  ["DataRobot", "other", "datarobot.com", FA], ["H2O.ai", "other", "h2o.ai", FA], ["Dataiku", "other", "dataiku.com", FA],
  ["Anduril", "greenhouse", "andurilindustries", F], ["Shield AI", "lever", "shieldai", F], ["Applied Intuition", "other", "appliedintuition.com", F],
  ["Samsara", "greenhouse", "samsara", F], ["Brex", "greenhouse", "brex", F], ["Plaid", "other", "plaid.com", F],
  // Data and cloud platforms (GenAI architect / FDE)
  ["Snowflake", "other", "snowflake.com", FA], ["Google Cloud", "other", "google.com", A], ["Amazon Web Services", "other", "amazon.jobs", A],
  ["Microsoft", "other", "microsoft.com", MA], ["NVIDIA", "other", "nvidia.com", FA], ["Salesforce", "other", "salesforce.com", MA],
  ["ServiceNow", "other", "servicenow.com", MA], ["Oracle", "other", "oracle.com", A], ["IBM", "other", "ibm.com", MA],
  ["MongoDB", "greenhouse", "mongodb", A], ["Elastic", "greenhouse", "elastic", A], ["Confluent", "other", "confluent.io", A],
  ["Datadog", "greenhouse", "datadog", A], ["Twilio", "greenhouse", "twilio", A], ["Cloudflare", "greenhouse", "cloudflare", A],
  ["HashiCorp", "other", "hashicorp.com", A], ["Okta", "greenhouse", "okta", A], ["Workday", "other", "workday.com", MA],
  ["SAP", "other", "sap.com", MA], ["Adobe", "other", "adobe.com", MA], ["Intuit", "other", "intuit.com", MA],
  ["Atlassian", "other", "atlassian.com", MA], ["HubSpot", "other", "hubspot.com", MA], ["Zoom", "other", "zoom.us", MA],
  ["Dell Technologies", "other", "dell.com", MA], ["HPE", "other", "hpe.com", MA], ["Cisco", "other", "cisco.com", MA],
  ["Palo Alto Networks", "other", "paloaltonetworks.com", MA], ["CrowdStrike", "other", "crowdstrike.com", MA], ["Splunk", "other", "splunk.com", A],
  // Consulting and SI (AI lead / architect)
  ["Accenture", "other", "accenture.com", MA], ["Deloitte", "other", "deloitte.com", MA], ["PwC", "other", "pwc.com", MA],
  ["EY", "other", "ey.com", MA], ["KPMG", "other", "kpmg.com", MA], ["McKinsey (QuantumBlack)", "other", "mckinsey.com", MA],
  ["Boston Consulting Group (BCG X)", "other", "bcg.com", MA], ["Bain & Company", "other", "bain.com", MA], ["Slalom", "other", "slalom.com", MA],
  ["Capgemini", "other", "capgemini.com", MA], ["Cognizant", "other", "cognizant.com", MA], ["Infosys", "other", "infosys.com", MA],
  ["TCS", "other", "tcs.com", MA], ["Wipro", "other", "wipro.com", MA], ["Thoughtworks", "other", "thoughtworks.com", MA],
  ["Booz Allen Hamilton", "other", "boozallen.com", MA], ["Guidehouse", "other", "guidehouse.com", MA], ["Perficient", "other", "perficient.com", MA],
  // Dallas-Fort Worth enterprises (AI manager)
  ["AT&T", "other", "att.com", M], ["Toyota North America", "other", "toyota.com", M], ["Capital One", "other", "capitalone.com", M],
  ["JPMorgan Chase", "other", "jpmorganchase.com", M], ["Charles Schwab", "other", "schwab.com", M], ["McKesson", "other", "mckesson.com", M],
  ["Texas Instruments", "other", "ti.com", M], ["American Airlines", "other", "aa.com", M], ["Southwest Airlines", "other", "southwest.com", M],
  ["State Farm", "other", "statefarm.com", M], ["Goldman Sachs", "other", "goldmansachs.com", M], ["Bank of America", "other", "bankofamerica.com", M],
  ["Wells Fargo", "other", "wellsfargo.com", M], ["Citi", "other", "citi.com", M], ["Fidelity Investments", "other", "fidelity.com", M],
  ["Comerica", "other", "comerica.com", M], ["Tenet Healthcare", "other", "tenethealth.com", M], ["Baylor Scott & White", "other", "bswhealth.com", M],
  ["CBRE", "other", "cbre.com", M], ["Kimberly-Clark", "other", "kimberly-clark.com", M], ["7-Eleven", "other", "7-eleven.com", M],
  ["Frito-Lay (PepsiCo)", "other", "pepsico.com", M], ["Dr Pepper (Keurig Dr Pepper)", "other", "keurigdrpepper.com", M], ["J.C. Penney", "other", "jcpenney.com", M],
  ["Lennox", "other", "lennox.com", M], ["Jacobs", "other", "jacobs.com", M], ["Fluor", "other", "fluor.com", M],
  ["Vistra", "other", "vistracorp.com", M], ["Energy Transfer", "other", "energytransfer.com", M], ["ExxonMobil", "other", "exxonmobil.com", M],
  ["Lockheed Martin", "other", "lockheedmartin.com", M], ["Raytheon (RTX)", "other", "rtx.com", M], ["Bell Textron", "other", "textron.com", M],
  ["BNSF Railway", "other", "bnsf.com", M], ["Match Group", "other", "mtch.com", M], ["Topgolf", "other", "topgolf.com", M],
  ["Sabre", "other", "sabre.com", M], ["Tyler Technologies", "other", "tylertech.com", M], ["Mr. Cooper", "other", "mrcooper.com", M],
  ["Globe Life", "other", "globelifeinsurance.com", M], ["Builders FirstSource", "other", "bldr.com", M], ["Celanese", "other", "celanese.com", M],
  ["Verizon", "other", "verizon.com", M], ["T-Mobile", "other", "t-mobile.com", M], ["Ericsson", "other", "ericsson.com", M],
  ["Samsung (SRA)", "other", "samsung.com", M], ["Thomson Reuters", "other", "thomsonreuters.com", MA], ["Vizient", "other", "vizientinc.com", M],
  ["CVS Health", "other", "cvshealth.com", M], ["UnitedHealth Group (Optum)", "other", "unitedhealthgroup.com", M], ["Humana", "other", "humana.com", M],
  ["Elevance Health", "other", "elevancehealth.com", M], ["Cigna", "other", "thecignagroup.com", M], ["HCA Healthcare", "other", "hcahealthcare.com", M],
  // Large retailers and CPG (domain fit with retail AI experience)
  ["Walmart Global Tech", "other", "walmart.com", M], ["Target", "other", "target.com", M], ["Home Depot", "other", "homedepot.com", M],
  ["Lowe's", "other", "lowes.com", M], ["Costco", "other", "costco.com", M], ["Albertsons", "other", "albertsons.com", M],
  ["H-E-B", "other", "heb.com", M], ["Ahold Delhaize", "other", "aholddelhaize.com", M], ["Instacart", "greenhouse", "instacart", MA],
  ["DoorDash", "greenhouse", "doordash", MA], ["Uber", "other", "uber.com", MA], ["Lyft", "other", "lyft.com", MA],
  ["Amazon", "other", "amazon.jobs", M], ["Best Buy", "other", "bestbuy.com", M], ["Macy's", "other", "macys.com", M],
  ["Nike", "other", "nike.com", M], ["Starbucks", "other", "starbucks.com", M], ["McDonald's", "other", "mcdonalds.com", M],
  ["Procter & Gamble", "other", "pg.com", M], ["Unilever", "other", "unilever.com", M], ["Mars", "other", "mars.com", M],
  ["General Mills", "other", "generalmills.com", M], ["Kraft Heinz", "other", "kraftheinz.com", M], ["Nestle", "other", "nestle.com", M],
  ["Dunnhumby", "other", "dunnhumby.com", M], ["NielsenIQ", "other", "nielseniq.com", M], ["Circana", "other", "circana.com", M],
  ["Wayfair", "other", "wayfair.com", MA], ["eBay", "other", "ebay.com", MA], ["Etsy", "other", "etsy.com", MA],
  ["Chewy", "other", "chewy.com", M], ["Shopify", "other", "shopify.com", MA], ["Faire", "greenhouse", "faire", MA],
  // Finance and insurance
  ["American Express", "other", "americanexpress.com", M], ["Visa", "other", "visa.com", M], ["Mastercard", "other", "mastercard.com", M],
  ["PayPal", "other", "paypal.com", MA], ["Morgan Stanley", "other", "morganstanley.com", M], ["BlackRock", "other", "blackrock.com", M],
  ["Vanguard", "other", "vanguardjobs.com", M], ["USAA", "other", "usaa.com", M], ["Progressive", "other", "progressive.com", M],
  ["Allstate", "other", "allstate.com", M], ["Liberty Mutual", "other", "libertymutual.com", M], ["Nationwide", "other", "nationwide.com", M],
  ["Travelers", "other", "travelers.com", M], ["MetLife", "other", "metlife.com", M], ["Prudential", "other", "prudential.com", M],
  ["Discover", "other", "discover.com", M], ["Synchrony", "other", "synchrony.com", M], ["Ally", "other", "ally.com", M],
  ["SoFi", "other", "sofi.com", MA], ["Chime", "greenhouse", "chime", MA], ["Affirm", "greenhouse", "affirm", MA],
  ["Robinhood", "greenhouse", "robinhood", MA], ["Coinbase", "greenhouse", "coinbase", MA], ["Block (Square)", "other", "block.xyz", MA],
  ["Stripe", "greenhouse", "stripe", MA], ["Intuit Credit Karma", "other", "creditkarma.com", MA], ["Experian", "other", "experian.com", M],
  ["Equifax", "other", "equifax.com", M], ["TransUnion", "other", "transunion.com", M], ["FICO", "other", "fico.com", M],
  // Big tech and well-known product companies
  ["Meta", "other", "meta.com", MA], ["Apple", "other", "apple.com", MA], ["Netflix", "other", "netflix.com", MA],
  ["LinkedIn", "other", "linkedin.com", MA], ["Airbnb", "greenhouse", "airbnb", MA], ["Pinterest", "greenhouse", "pinterest", MA],
  ["Reddit", "greenhouse", "reddit", MA], ["Spotify", "lever", "spotify", MA], ["Dropbox", "greenhouse", "dropbox", MA],
  ["Figma", "greenhouse", "figma", MA], ["Asana", "greenhouse", "asana", MA], ["Zillow", "other", "zillow.com", MA],
  ["Expedia", "other", "expediagroup.com", MA], ["Booking Holdings", "other", "bookingholdings.com", MA], ["Indeed", "other", "indeed.com", MA],
  ["Grammarly", "greenhouse", "grammarly", MA], ["Duolingo", "greenhouse", "duolingo", MA], ["Roblox", "greenhouse", "roblox", MA],
  ["GitLab", "greenhouse", "gitlab", MA], ["GitHub", "other", "github.com", MA], ["Snap", "other", "snap.com", MA],
  ["Qualcomm", "other", "qualcomm.com", MA], ["Intel", "other", "intel.com", MA], ["AMD", "other", "amd.com", MA],
  // Healthcare AI and health tech
  ["Tempus AI", "other", "tempus.com", MA], ["Komodo Health", "greenhouse", "komodohealth", MA], ["Flatiron Health", "other", "flatiron.com", MA],
  ["Epic Systems", "other", "epic.com", MA], ["Oracle Health", "other", "oracle.com", MA], ["GE HealthCare", "other", "gehealthcare.com", MA],
  ["Philips", "other", "philips.com", MA], ["Pfizer", "other", "pfizer.com", M], ["Johnson & Johnson", "other", "jnj.com", M],
  ["Medtronic", "other", "medtronic.com", M], ["Abbott", "other", "abbott.com", M], ["Cardinal Health", "other", "cardinalhealth.com", M],
  ["Oscar Health", "greenhouse", "oscar", MA], ["Devoted Health", "other", "devoted.com", MA], ["Included Health", "other", "includedhealth.com", MA],
  ["Geneia", "other", "geneia.com", M], ["Cotiviti", "other", "cotiviti.com", M], ["Change Healthcare (Optum)", "other", "optum.com", M],
];

/** One entry per ATS + slug (the database's unique key); repeated sites merge their tracks. */
export const DEFAULT_WATCHLIST: WatchCompany[] = [
  ...SEEDS.reduce((m, [name, ats, slug, tracks]) => {
    const key = `${ats}:${slug.toLowerCase()}`;
    const prev = m.get(key);
    m.set(key, prev ? { ...prev, tracks: [...new Set([...prev.tracks, ...tracks])] } : { name, ats, slug, tracks });
    return m;
  }, new Map<string, WatchCompany>()).values(),
];

/** Starter-list entries that turned out to be wrong (404 on the ATS feed), mapped to their replacement. Applied to saved watchlists at scan time. */
export const WATCHLIST_FIXES: Record<string, { ats: WatchCompany["ats"]; slug: string }> = {
  "ashby:hebbia": { ats: "other", slug: "hebbia.com" },
  "lever:mistral": { ats: "other", slug: "mistral.ai" },
  "ashby:anysphere": { ats: "other", slug: "cursor.com" },
  "greenhouse:fireworksai": { ats: "other", slug: "fireworks.ai" },
  "ashby:retool": { ats: "other", slug: "retool.com" },
  "greenhouse:moveworks": { ats: "other", slug: "moveworks.com" },
  "greenhouse:instabase": { ats: "other", slug: "instabase.com" },
  "lever:plaid": { ats: "other", slug: "plaid.com" },
};
