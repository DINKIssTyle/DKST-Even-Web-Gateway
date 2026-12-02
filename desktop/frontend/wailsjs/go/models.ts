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
	
	export class Article {
	    id: number;
	    siteId: number;
	    siteName?: string;
	    externalKey: string;
	    title: string;
	    url: string;
	    author: string;
	    publishedAt: string;
	    summary: string;
	    contentText: string;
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
	        this.url = source["url"];
	        this.author = source["author"];
	        this.publishedAt = source["publishedAt"];
	        this.summary = source["summary"];
	        this.contentText = source["contentText"];
	        this.imageUrl = source["imageUrl"];
	        this.isRead = source["isRead"];
	        this.fetchedAt = source["fetchedAt"];
	    }
	}
	export class ArticleSummary {
	    id: number;
	    siteId: number;
	    title: string;
	    url: string;
	    author: string;
	    publishedAt: string;
	    summary: string;
	    hasImage: boolean;
	    hasContent: boolean;
	    isRead: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ArticleSummary(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.siteId = source["siteId"];
	        this.title = source["title"];
	        this.url = source["url"];
	        this.author = source["author"];
	        this.publishedAt = source["publishedAt"];
	        this.summary = source["summary"];
	        this.hasImage = source["hasImage"];
	        this.hasContent = source["hasContent"];
	        this.isRead = source["isRead"];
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
	    }
	}
	export class Site {
	    id: number;
	    name: string;
	    url: string;
	    kind: string;
	    renderMode: string;
	    listSelector: string;
	    titleSelector: string;
	    contentSelector: string;
	    excludeKeywords: string;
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
	        this.listSelector = source["listSelector"];
	        this.titleSelector = source["titleSelector"];
	        this.contentSelector = source["contentSelector"];
	        this.excludeKeywords = source["excludeKeywords"];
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
	}

}

