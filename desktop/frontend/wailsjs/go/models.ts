export namespace ai {
	
	export class TestResult {
	    ok: boolean;
	    model: string;
	    reply: string;
	    latencyMs: number;
	    baseUrl: string;
	
	    static createFrom(source: any = {}) {
	        return new TestResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.ok = source["ok"];
	        this.model = source["model"];
	        this.reply = source["reply"];
	        this.latencyMs = source["latencyMs"];
	        this.baseUrl = source["baseUrl"];
	    }
	}

}

export namespace scraper {
	
	export class RefreshAllResult {
	    total: number;
	    succeeded: number;
	    failed: number;
	    errors?: string[];
	
	    static createFrom(source: any = {}) {
	        return new RefreshAllResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.total = source["total"];
	        this.succeeded = source["succeeded"];
	        this.failed = source["failed"];
	        this.errors = source["errors"];
	    }
	}
	export class TestSiteResult {
	    detectedKind: string;
	    finalUrl: string;
	    articles: store.Article[];
	    sampleContent: string;
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new TestSiteResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.detectedKind = source["detectedKind"];
	        this.finalUrl = source["finalUrl"];
	        this.articles = this.convertValues(source["articles"], store.Article);
	        this.sampleContent = source["sampleContent"];
	        this.error = source["error"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace server {
	
	export class ServerStatus {
	    running: boolean;
	    idle: boolean;
	    lastClientAt?: string;
	    host: string;
	    port: number;
	    localUrl: string;
	    lanUrls: string[];
	    tunnelRunning: boolean;
	    tunnelUrl: string;
	    tunnelError?: string;
	
	    static createFrom(source: any = {}) {
	        return new ServerStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.running = source["running"];
	        this.idle = source["idle"];
	        this.lastClientAt = source["lastClientAt"];
	        this.host = source["host"];
	        this.port = source["port"];
	        this.localUrl = source["localUrl"];
	        this.lanUrls = source["lanUrls"];
	        this.tunnelRunning = source["tunnelRunning"];
	        this.tunnelUrl = source["tunnelUrl"];
	        this.tunnelError = source["tunnelError"];
	    }
	}

}

export namespace store {
	
	export class AICustomPrompt {
	    index: number;
	    name: string;
	    prompt: string;
	
	    static createFrom(source: any = {}) {
	        return new AICustomPrompt(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.index = source["index"];
	        this.name = source["name"];
	        this.prompt = source["prompt"];
	    }
	}
	export class AIConfig {
	    endpoint: string;
	    apiKey: string;
	    model: string;
	    customPrompts: AICustomPrompt[];
	
	    static createFrom(source: any = {}) {
	        return new AIConfig(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.endpoint = source["endpoint"];
	        this.apiKey = source["apiKey"];
	        this.model = source["model"];
	        this.customPrompts = this.convertValues(source["customPrompts"], AICustomPrompt);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class Article {
	    id: number;
	    siteId: number;
	    siteName?: string;
	    externalKey: string;
	    title: string;
	    aiTitle?: string;
	    url: string;
	    author: string;
	    publishedAt: string;
	    summary: string;
	    contentText: string;
	    aiContent?: string;
	    aiContentPending?: boolean;
	    imageUrl: string;
	    isRead: boolean;
	    fetchedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new Article(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.siteId = source["siteId"];
	        this.siteName = source["siteName"];
	        this.externalKey = source["externalKey"];
	        this.title = source["title"];
	        this.aiTitle = source["aiTitle"];
	        this.url = source["url"];
	        this.author = source["author"];
	        this.publishedAt = source["publishedAt"];
	        this.summary = source["summary"];
	        this.contentText = source["contentText"];
	        this.aiContent = source["aiContent"];
	        this.aiContentPending = source["aiContentPending"];
	        this.imageUrl = source["imageUrl"];
	        this.isRead = source["isRead"];
	        this.fetchedAt = source["fetchedAt"];
	    }
	}
	export class ArticleSummary {
	    id: number;
	    siteId: number;
	    siteName?: string;
	    title: string;
	    aiTitle?: string;
	    url: string;
	    author: string;
	    publishedAt: string;
	    fetchedAt?: string;
	    summary: string;
	    hasImage: boolean;
	    hasContent: boolean;
	    hasAiContent?: boolean;
	    isRead: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ArticleSummary(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.siteId = source["siteId"];
	        this.siteName = source["siteName"];
	        this.title = source["title"];
	        this.aiTitle = source["aiTitle"];
	        this.url = source["url"];
	        this.author = source["author"];
	        this.publishedAt = source["publishedAt"];
	        this.fetchedAt = source["fetchedAt"];
	        this.summary = source["summary"];
	        this.hasImage = source["hasImage"];
	        this.hasContent = source["hasContent"];
	        this.hasAiContent = source["hasAiContent"];
	        this.isRead = source["isRead"];
	    }
	}
	export class CollectionConfig {
	    siteIds: number[];
	    readFilter: string;
	    includeKeywords?: string;
	    excludeKeywords?: string;
	    matchAllInclude?: boolean;
	    maxAgeHours?: number;
	
	    static createFrom(source: any = {}) {
	        return new CollectionConfig(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.siteIds = source["siteIds"];
	        this.readFilter = source["readFilter"];
	        this.includeKeywords = source["includeKeywords"];
	        this.excludeKeywords = source["excludeKeywords"];
	        this.matchAllInclude = source["matchAllInclude"];
	        this.maxAgeHours = source["maxAgeHours"];
	    }
	}
	export class ProxyRoute {
	    id: number;
	    name: string;
	    slug: string;
	    targetUrl: string;
	    methods: string;
	    cacheTtlSec: number;
	    minIntervalMs: number;
	    customHeaders: string;
	    enabled: boolean;
	    createdAt: string;
	    updatedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new ProxyRoute(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.slug = source["slug"];
	        this.targetUrl = source["targetUrl"];
	        this.methods = source["methods"];
	        this.cacheTtlSec = source["cacheTtlSec"];
	        this.minIntervalMs = source["minIntervalMs"];
	        this.customHeaders = source["customHeaders"];
	        this.enabled = source["enabled"];
	        this.createdAt = source["createdAt"];
	        this.updatedAt = source["updatedAt"];
	    }
	}
	export class ServerConfig {
	    host: string;
	    port: number;
	    apiToken: string;
	    allowPrivateNetwork: boolean;
	    chromePath: string;
	    autoStartServer: boolean;
	    launchAtLogin: boolean;
	    idlePauseMinutes: number;
	    enablePwa: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ServerConfig(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.host = source["host"];
	        this.port = source["port"];
	        this.apiToken = source["apiToken"];
	        this.allowPrivateNetwork = source["allowPrivateNetwork"];
	        this.chromePath = source["chromePath"];
	        this.autoStartServer = source["autoStartServer"];
	        this.launchAtLogin = source["launchAtLogin"];
	        this.idlePauseMinutes = source["idlePauseMinutes"];
	        this.enablePwa = source["enablePwa"];
	    }
	}
	export class Site {
	    id: number;
	    name: string;
	    url: string;
	    kind: string;
	    renderMode: string;
	    userAgent: string;
	    listSelector: string;
	    titleSelector: string;
	    contentSelector: string;
	    excludeKeywords: string;
	    titleAiPrompt: string;
	    contentAiPrompt: string;
	    collectionConfig?: CollectionConfig;
	    refreshIntervalMin: number;
	    maxArticles: number;
	    enabled: boolean;
	    sortOrder: number;
	    lastFetchedAt: string;
	    lastError: string;
	    articleCount: number;
	    unreadCount: number;
	    createdAt: string;
	    updatedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new Site(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.url = source["url"];
	        this.kind = source["kind"];
	        this.renderMode = source["renderMode"];
	        this.userAgent = source["userAgent"];
	        this.listSelector = source["listSelector"];
	        this.titleSelector = source["titleSelector"];
	        this.contentSelector = source["contentSelector"];
	        this.excludeKeywords = source["excludeKeywords"];
	        this.titleAiPrompt = source["titleAiPrompt"];
	        this.contentAiPrompt = source["contentAiPrompt"];
	        this.collectionConfig = this.convertValues(source["collectionConfig"], CollectionConfig);
	        this.refreshIntervalMin = source["refreshIntervalMin"];
	        this.maxArticles = source["maxArticles"];
	        this.enabled = source["enabled"];
	        this.sortOrder = source["sortOrder"];
	        this.lastFetchedAt = source["lastFetchedAt"];
	        this.lastError = source["lastError"];
	        this.articleCount = source["articleCount"];
	        this.unreadCount = source["unreadCount"];
	        this.createdAt = source["createdAt"];
	        this.updatedAt = source["updatedAt"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

