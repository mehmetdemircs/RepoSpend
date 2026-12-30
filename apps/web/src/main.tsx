import { publicDemo, demoInputs, demoNow, apiFetch, preferenceKey } from "./demo";
import React from "react";
import { DemoGuide, demoPages, syncDemoHead } from "./demo-pages";
import { Capacity, CapacityStrip, SubscriptionPolicy, Efficiency, Reductions } from "./diagnostics";
import { BatteryMedium, Gauge } from "lucide-react";
import ReactDOM from "react-dom/client";
import { AppWindow, ArrowDownUp, Blocks, Bot, BrainCircuit, Calculator, ChartNoAxesCombined, CircleDollarSign, Code2, Columns3, Command, Copy, Cpu, Database, Download, ExternalLink, Filter, FlaskConical, FolderGit2, FolderOpen, Github, GitBranch, Info, LayoutDashboard, LayoutPanelTop, MonitorCog, PanelLeftClose, PanelLeftOpen, RefreshCw, Rocket, Search, Settings, Sparkles, SquareTerminal, Terminal, TriangleAlert, X } from "lucide-react";
import { isLocalCommandSession, isLocalZeroPricing, isPartlyPriced, overduePricingNotices, resolvePricingForModel, unpricedTokensOf, type DashboardFilterOptions } from "@repospend/types";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Area,
  AreaChart,
  Rectangle,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  chartLimitOptions,
  colors,
  defaultSessionColumns,
  metricOptions,
  pageSizeOptions,
  rangeOptions,
  sessionColumnOptions,
  type ApiData,
  type AgentFrictionRepo,
  type BreakdownTab,
  type DisplaySettings,
  type FilterSortMode,
  type Filters,
  type InsightItem,
  type MetricBreakdownRow,
  type MetricKey,
  type ModelSortKey,
  type ModelUsageRow,
  type ModelPricing,
  type PickerIcon,
  type PickerOption,
  type PopoverPosition,
  type PricingProviderFilter,
  type PricingResponse,
  type PricingViewFilter,
  type QuickSessionFilter,
  type RangePreset,
  type RepoSpendConfig,
  type RepoCommandTotals,
  type RepoCostConcentration,
  type RepoDetailTab,
  type RepoModelSpend,
  type RepoReviewSession,
  type RepoRow,
  type RepoSessionQuickFilter,
  type RepoSortKey,
  type RtkCommand,
  type RtkCommandSortKey,
  type RtkGain,
  type RtkUnhandledCommand,
  type Session,
  type SessionColumnKey,
  type SessionDetailTab,
  type SessionSortKey,
  type SettingsTab,
  type SortDirection,
  type Summary,
  type TimelineRoleFilter,
  type UsageGroup,
  type ViewKey,
} from "./app-types";
import type { TooltipProps } from "recharts";
import type { NameType, ValueType } from "recharts/types/component/DefaultTooltipContent";
import { compactNumber, count, countExact, currencyCompact, formatDateTime, formatDuration, formatShortDateTime, costGapNote, costGapText, costLabel, hasCostGap, money, moneyExact, percent, percentExact, shortPath, tokens, tokensExact, unsplitTokens, type CostCoverage } from "./format";
import { newestSnapshot, REPORT_FRESH_MS } from "./report-cache";
import { buildRangeSearch, buildUrlPath, buildUrlSearch, parseUrlState } from "./url-state";
import { CostLabPage } from "./cost-lab";
import { costLabChoiceKey, usePreparedReports } from "./reports";
import { useCapacityChecks } from "./capacity-store";
import {
  buildGroupPickerOptions,
  buildSourcePickerOptions,
  dateInputValue,
  downloadText,
  groupUsageForChart,
  metricLabel,
  metricTick,
  outcomeLabel,
  outcomeTitle,
  presetRange,
  rangeLabel,
  readDisplaySettings,
  readFilterSortMode,
  sourceLabel,
  surfaceLabel,
  toggleFilterValue,
  tooltipMetric,
  uniquePickerOptions,
  withRepoSessions,
  metricValue,
} from "./ui-utils";
import {
  agentFrictionRepos,
  repoReviewCost,
  aggregationMethodLabel,
  compactModelLabel,
  confidenceLabel,
  cursorSourceEnabled,
  exportReposCsv,
  exportSessionsCsv,
  failureTypeLabel,
  findSessionById,
  importantCommandFailures,
  insightSeverity,
  isCostOutlier,
  issueImpactLabel,
  listText,
  modelUsageRows,
  nullableNumber,
  parseRecentRtkCommand,
  parseTokenAmount,
  polishCostLanguage,
  pricingMissing,
  pricingFree,
  localZeroKeysFromWarnings,
  longContextCardLabel,
  zeroRateProviders,
  isLocalProvider,
  pricingRowUsage,
  freeModelsFromWarnings,
  pricingEditModel,
  changedPricingModels,
  nextPricingDraft,
  pricingGapReason,
  pricingProvider,
  pricingRows,
  pricingRowNote,
  unpricedModelsFromWarnings,
  usedPricingModels,
  readableCommandName,
  readableIssueLabel,
  readableWarning,
  relativeTimeLabel,
  repoCommandTotals,
  repoCostConcentration,
  repoCostDriverExplanation,
  repoDailyBreakdown,
  fillDayGaps,
  repoModelBreakdown,
  repoRows,
  repoRowsFromGroup,
  rtkHookLabel,
  rtkRecommendedActions,
  sessionBadges,
  sessionConcernSignals,
  sessionCostTotal,
  sessionCostOutlierThreshold,
  sessionDisplayTitle,
  sessionFullTitle,
  sessionModelSummary,
  sessionShortId,
  sessionTitleSource,
  sessionMatchesQuickFilter,
  sessionMatchesRepoQuickFilter,
  sessionMatchesSearch,
  sessionNeedsCommandReview,
  sessionPositiveSignals,
  shortCommand,
  sortedRtkCommands,
  sortModelRows,
  sortRepoRows,
  savedSessionColumns,
  sessionSurfaceLabel,
  sortSessionRows,
  sourceDetectedPaths,
  sourceEmptyFix,
  sourceHomePath,
  sourceImportedSessions,
  sourcePrimaryDataFound,
  tokenStats,
  topDashboardActions,
  topSessionsToReview,
  usageBreakdownRows,
  usePagination,
} from "./selectors";
import "./styles.css";
import "./focus.css";
import { AgentPanel, ComparePeriod, hues } from "./agents";
import { ViewTools } from "./view-tools";
import "./explore.css";
import "./compare.css";
import { matchesModel } from "./model-picker";
import { Rankings, DailyTrend, ModelComparison } from "./comparisons";
const chartTooltipStyle = {
  background: "#0f172a",
  border: "1px solid rgba(148, 163, 184, 0.22)",
  borderRadius: 10,
  color: "#e5e7eb",
};
const chartTooltipLabelStyle = { color: "#f8fafc", fontWeight: 700 };
const chartTooltipItemStyle = { color: "#e5e7eb" };
const positiveBarMinPointSize = (value: number | null | undefined) => (typeof value === "number" && value > 0 ? 3 : 0);

const viewMeta: Record<ViewKey, { title: string; subtitle: string }> = {
  agents: {title:"Agents",subtitle:"Compare coding clients and investigate their busiest sessions"},
  dashboard: { title: "Overview", subtitle: "Your local AI coding activity at a glance" },
  sessions: { title: "Sessions", subtitle: "Inspect metadata, surfaces, outcomes, commands, and parse status" },
  sessionDetail: { title: "Session Detail", subtitle: "One local AI coding session, with signals and token shape" },
  repos: { title: "Repos / folders", subtitle: "Compare local AI coding usage, API-equivalent cost, productivity, and warnings by Git repo or inferred folder" },
  repoDetail: { title: "Repo / folder detail", subtitle: "Focused repo or folder usage, sessions, warnings, and command signals" },
  models: { title: "Models", subtitle: "Compare model token shape, API-equivalent cost, cache reuse, and repo concentration" },
  costLab: { title: "Cost lab", subtitle: "Compare model prices and see what changed your API-equivalent cost" },
  commands: { title: "Agent Friction", subtitle: "Possible failed commands separated from harmless shell exits" },
  insights: { title: "Usage Health", subtitle: "What looks good, what needs attention, and why" },
  capacity: { title:"Capacity", subtitle:"Subscription windows and reset times" },
  efficiency: { title:"Efficiency", subtitle:"Cache reuse, context growth and repeated work" },
  rtk: { title: "RTK Insights", subtitle: "Token savings from RTK command proxy" },
  settings: { title: "Settings", subtitle: "Local pricing and dashboard configuration" },
};

const viewIcons: Record<ViewKey, React.ReactElement> = {
  agents: <Bot />,
  dashboard: <LayoutDashboard />,
  sessions: <Terminal />,
  sessionDetail: <Terminal />,
  repos: <FolderGit2 />,
  repoDetail: <FolderGit2 />,
  models: <BrainCircuit />,
  costLab: <FlaskConical />,
  commands: <TriangleAlert />,
  insights: <Info />,
  capacity: <BatteryMedium />,
  efficiency: <Sparkles />,
  rtk: <Command />,
  settings: <Settings />,
};

const repoDetailSessionColumns: SessionColumnKey[] = ["commands", "commandIssues", "edits"];

type SessionSearchIntent = { search: string; key: number };
type PricingFeedback = { tone: "info" | "success" | "error"; text: string };

const diagnosticViews = [
  {id:"commands", label:"Command failures"},
  {id:"rtk", label:"RTK"},
  {id:"insights", label:"Data quality"},
] as const;

const pages = publicDemo ? demoPages(demoInputs) : [];
function App() {
  const [menuOpen,setMenuOpen] = React.useState(false);
  const menuButton = React.useRef<HTMLButtonElement>(null);
  const initialUrlState = React.useMemo(() => parseUrlState(), []);
  const [data, setData] = React.useState<ApiData | null>(null);
  const [optionsSnapshot, setOptionsSnapshot] = React.useState<{query:string; data:ApiData; at:number} | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [rangePreset, setRangePreset] = React.useState<RangePreset>(initialUrlState.rangePreset);
  const latestPreset = React.useRef(rangePreset);
  React.useLayoutEffect(() => { latestPreset.current = rangePreset; }, [rangePreset]);
  const [filters, setFilters] = React.useState<Filters>(initialUrlState.filters);
  const [metric, setMetric] = React.useState<MetricKey>(initialUrlState.metric);
  const [selectedRepo, setSelectedRepo] = React.useState<string | null>(initialUrlState.selectedRepo);
  const [selectedSessionId, setSelectedSessionId] = React.useState<string | null>(initialUrlState.selectedSessionId);
  const [sessionDetailInitialTab, setSessionDetailInitialTab] = React.useState<SessionDetailTab>("overview");
  const [labSection, setLabSection] = React.useState("Simulator");
  const [activeView, setActiveView] = React.useState<ViewKey>(initialUrlState.activeView);
  // null = no unsaved edits; the editor then shows the saved table, so a refresh can never overwrite a draft.
  const [pricingDraft, setPricingDraft] = React.useState<Record<string, ModelPricing> | null>(null);
  const [pricingSaving, setPricingSaving] = React.useState(false);
  const [pricingFeedback, setPricingFeedback] = React.useState<PricingFeedback | null>(null);
  const [pricingStatus, setPricingStatus] = React.useState<string | null>(null);
  const [sessionSearchIntent, setSessionSearchIntent] = React.useState<SessionSearchIntent | null>(null);
  const [filterSortMode, setFilterSortMode] = React.useState<FilterSortMode>(() => readFilterSortMode());
  const [displaySettings, setDisplaySettings] = React.useState<DisplaySettings>(() => readDisplaySettings());
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(false);
  const [refreshNonce, setRefreshNonce] = React.useState(0);
  const firstUrlSync = React.useRef(true);
  const suppressNextUrlSync = React.useRef(false);


  const query = React.useMemo(() => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => {
      if (Array.isArray(value)) {
        if (value.length) params.set(key, value.join(","));
      } else if (value) {
        params.set(key, value);
      }
    });
    if (displaySettings.splitSourceApps) params.set("splitSourceApps", "true");
    return params.toString();
  }, [displaySettings.splitSourceApps, filters]);
  const filterOptionsQuery = React.useMemo(() => {
    const params = new URLSearchParams();
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    if (displaySettings.splitSourceApps) params.set("splitSourceApps", "true");
    return params.toString();
  }, [displaySettings.splitSourceApps, filters.from, filters.to]);

  const filterOptionsData = optionsSnapshot?.query === filterOptionsQuery ? optionsSnapshot.data : null;
  const diagnostic = diagnosticViews.some(item => item.id === activeView);
  const [preferenceVersion,resetPreferences]=React.useReducer((v:number)=>v+1,0);
  const [chartsOpen, setChartsOpen] = React.useState(()=>{
    try { return localStorage.getItem(preferenceKey("repospend.charts"))==="open"; } catch {return false;}
  });
  const [dense,setDense] = React.useState(()=>{try{return localStorage.getItem(preferenceKey("repospend.dense"))==="true"}catch{return false}});
  const loaded = React.useRef<{query:string;nonce:number;at:number} | null>(null);
  const standalone = activeView === "capacity" || activeView === "rtk";
  // Efficiency reads its own compact report. Its filters only need choices, never the session payload.
  const lightView = activeView === "efficiency";
  const [shell, setShell] = React.useState<{query:string;nonce:number;data:DashboardFilterOptions;at:number} | null>(null);
  const shellData = shell?.query === filterOptionsQuery && shell.nonce === refreshNonce ? shell.data : null;
  const [searchResults, setSearchResults] = React.useState<{ query: string; nonce: number; data?: SearchData; at?: number; status?: "loading" | "error" } | null>(null);
  // Efficiency's filter choices expire with its report (one minute) and are refetched on the next visit.
  const lightOptions = newestSnapshot(filterOptionsData && optionsSnapshot, shellData && shell);
  const fresh = (at: number | undefined) => at !== undefined && Date.now() - at < REPORT_FRESH_MS;
  const queryStop = useScopeAbort(`${refreshNonce}:${query}`);
  const optionsStop = useScopeAbort(`${refreshNonce}:${filterOptionsQuery}`);
  React.useEffect(() => {
    if (!lightView) return;
    // Another page's dashboard error does not apply here; a failed rescan still reports below.
    setLoading(false);
    setError(null);
    if (!lightOptions.stale) return;
    let live = true;
    fetchJson<DashboardFilterOptions>(`/api/dashboard?${filterOptionsQuery ? filterOptionsQuery + "&" : ""}optionsOnly=1`, optionsStop.current.signal)
      .then(options => { if (live) setShell({query:filterOptionsQuery, nonce:refreshNonce, data:options, at:Date.now()}); })
      .catch(() => { /* Filters keep their selected values; the report shows its own errors. */ });
    return () => { live = false; };
  }, [lightView, filterOptionsQuery, refreshNonce, Boolean(filterOptionsData), Boolean(shellData)]); // Staleness alone never refetches while the page stays open.
  React.useEffect(() => {
    if (standalone || lightView) return;
    if (loaded.current?.query === query && loaded.current.nonce === refreshNonce && Date.now()-loaded.current.at < 60000 && filterOptionsData) {
      setError(null);
      setLoading(false);
      return;
    }
    let mounted = true;
    setLoading(true);
    setError(null);
    const { signal } = queryStop.current;
    fetchJson<ApiData>(`/api/dashboard?${query}`, signal)
      .then(withRepoSessions)
      .then((dashboard) => {
        if (!mounted) return;
        loaded.current={query,nonce:refreshNonce,at:Date.now()};
        setData(dashboard);
        if (query === filterOptionsQuery) setOptionsSnapshot({query:filterOptionsQuery,data:dashboard,at:Date.now()});
        else if (!filterOptionsData) {
          void fetchJson<ApiData>(`/api/dashboard${filterOptionsQuery ? `?${filterOptionsQuery}` : ""}`, signal)
            .then(withRepoSessions)
            .then((optionDashboard) => {
              if (mounted) setOptionsSnapshot({query:filterOptionsQuery,data:optionDashboard,at:Date.now()});
            })
            .catch(() => {
              if (mounted) setOptionsSnapshot(null);
            });
        }
      })
      .catch((apiError: unknown) => {
        if (mounted) setError(apiError instanceof Error ? apiError.message : String(apiError));
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [filterOptionsQuery, query, refreshNonce, standalone, lightView]);

  useCapacityChecks(refreshNonce);
  const viewSettled = standalone || lightView || (!loading && !error && loaded.current?.query === query && loaded.current.nonce === refreshNonce);
  usePreparedReports({ query, generation: refreshNonce, ready: viewSettled, view: activeView });

  React.useEffect(() => {
    const repoSource = filterOptionsData ?? data;
    if (repoSource && selectedRepo && !repoSource.repos.some((repo) => repo.id === selectedRepo)) {
      const root = repoSource.sessions.find((session) => session.worktreeRoot === selectedRepo)?.repoRoot;
      if (root) setSelectedRepo(root);
    }
  }, [data, filterOptionsData, selectedRepo]);

  // Keep only the originating list mounted while reading its detail. No search text is persisted.
  const origin = React.useRef<{view:"repos"|"sessions"; filters:Filters; range:RangePreset; y:number; query:string; url:string; snapshot:ApiData}>();
  // A saved or linked filter can legitimately have no activity in a new window.
  // Keep its chip visible until the user explicitly removes it.
  React.useEffect(() => {
    const handlePopState = () => {
      const state = parseUrlState();
      suppressNextUrlSync.current = true;
      setActiveView(state.activeView);
      setRangePreset(state.rangePreset);
      // A rolling preset resolves to fresh timestamps on every parse. Browser Back
      // to the exact list entry should restore its original query and pagination.
      const start=origin.current;
      setFilters(start?.view===state.activeView && start.url===window.location.href ? start.filters : state.filters);
      setMetric(state.metric);
      setSelectedRepo(state.selectedRepo);
      setSelectedSessionId(state.selectedSessionId);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const nextPath = buildUrlPath({ activeView, selectedRepo, selectedSessionId });
  const demoPage = publicDemo ? pages.find(item => item.path === nextPath) : undefined;
  React.useEffect(() => {
    // A clean demo repository path already encodes its sole repository filter.
    const implicitRepo = publicDemo && activeView === "repoDetail" && filters.repo.length === 1 && filters.repo[0] === selectedRepo;
    const nextSearch = buildUrlSearch({
      filters: implicitRepo ? { ...filters, repo: [] } : filters, rangePreset, metric,
      includeDefaultRange: Boolean(demoPage?.search),
    });
    const nextUrl = `${nextPath}${nextSearch}${window.location.hash}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (suppressNextUrlSync.current) {
      suppressNextUrlSync.current = false;
      if (publicDemo) syncDemoHead(demoPage);
      return;
    }
    // Canonicalizing a shared link must not add a second Back stop.
    const initial = firstUrlSync.current;
    firstUrlSync.current = false;
    if (nextUrl !== currentUrl) {
      if (initial) window.history.replaceState(window.history.state, "", nextUrl);
      else window.history.pushState(null, "", nextUrl);
    }
    if (publicDemo) syncDemoHead(demoPage);
  }, [activeView, filters, rangePreset, metric, selectedRepo, nextPath, demoPage]);

  React.useEffect(() => {
    try {
      window.localStorage.setItem(preferenceKey("repospend.filterSortMode"), filterSortMode);
    } catch {
      // Local-only preference persistence is optional; the dashboard still works without it.
    }
  }, [filterSortMode]);

  React.useEffect(() => {
    try {
      window.localStorage.setItem(preferenceKey("repospend.displaySettings.v2"), JSON.stringify(displaySettings));
    } catch {
      // Local-only preference persistence is optional; the dashboard still works without it.
    }
  }, [displaySettings]);

  const updateDisplaySettings = React.useCallback((next: Partial<DisplaySettings>) => {
    if (next.splitSourceApps !== undefined) {
      setFilters((current) => ({ ...current, sourceApp: [] }));
    }
    setDisplaySettings((current) => ({ ...current, ...next }));
  }, []);

  const refetchDashboard = React.useCallback(() => {
    setOptionsSnapshot(null);
    setShell(null);
    const preset = latestPreset.current;
    if (preset !== "custom") setFilters(current => ({ ...current, ...presetRange(preset) }));
    setRefreshNonce((current) => current + 1);
  }, []);

  const rescanLocalLogs = React.useCallback(() => {
    setLoading(true);
    setError(null);
    void apiFetch("/api/cache/refresh", {method:"POST"}).then(response=>{
      if (!response.ok) throw Error();
      refetchDashboard();
    }).catch(()=>{setLoading(false);setError("Could not refresh the local scan. Please retry.");});
  }, [refetchDashboard]);

  // Never offer another date range's choices on a page that skipped the dashboard read.
  const optionSource = lightView ? lightOptions.data : filterOptionsData ?? data;
  const pickerSortMode: FilterSortMode = "usage";
  const sourceOptions = buildSourcePickerOptions(optionSource?.sources ?? [], !optionSource ? [] : "sourceTotals" in optionSource ? optionSource.sourceTotals : optionSource.sessions, filters.source, pickerSortMode);
  const repoOptions = buildGroupPickerOptions(optionSource?.repos ?? [], filters.repo, pickerSortMode, "repo");
  const modelOptions = buildGroupPickerOptions(optionSource?.models ?? [], filters.model, pickerSortMode, "model");
  const appOptions = buildGroupPickerOptions(optionSource?.sourceApps ?? [], filters.sourceApp, pickerSortMode, "app");
  const filterBarVisible = viewShowsFiltersBar(activeView);
  const hiddenFilterNotice = !standalone && !filterBarVisible ? compactHiddenFilterNotice(filters, rangePreset) : null;
  // Search only ever offers the exact current scope (filters and scan). Data from another query or an earlier
  // refresh is never searched; Efficiency loads this scope's dashboard only once something is typed.
  // Efficiency never reloads the dashboard itself, so its search treats a dashboard over a minute old as expired.
  const dataMatchesScope = Boolean(data && loaded.current?.query === query && loaded.current.nonce === refreshNonce && (!lightView || fresh(loaded.current.at)));
  const searchReady = searchResults?.query === query && searchResults.nonce === refreshNonce ? searchResults : null;
  const searchData = standalone ? null : dataMatchesScope ? data : searchReady?.data ?? emptySearchData;
  const searchStatus = dataMatchesScope ? undefined : searchReady?.status ?? (lightView ? undefined : "loading");
  const loadSearchResults = React.useCallback(() => {
    if (searchReady?.status === "loading" || (searchReady?.data && fresh(searchReady.at))) return;
    const key = { query, nonce: refreshNonce };
    // Expired results stay searchable while they reload.
    setSearchResults({ ...searchReady, ...key, status: "loading" });
    const { signal } = queryStop.current;
    fetchJson<ApiData>(`/api/dashboard?${query}`, signal)
      .then((dashboard) => setSearchResults((current) => current?.query === key.query && current.nonce === key.nonce ? { ...key, data: { repos: dashboard.repos, models: dashboard.models, sessions: dashboard.sessions }, at: Date.now() } : current))
      .catch(() => setSearchResults((current) => current?.query === key.query && current.nonce === key.nonce ? signal.aborted ? null : { ...current, status: "error" } : current));
  }, [query, refreshNonce, searchReady]);

  const navigateToView = React.useCallback((view: ViewKey) => {
    setLabSection("Simulator");
    setMenuOpen(false);
    setActiveView(view);
  }, []);
  function rememberList(view:"repos"|"sessions"){
    if(activeView==="repoDetail" || activeView==="sessionDetail") return;
    origin.current = activeView===view && data ? {view,filters,range:rangePreset,y:window.scrollY,query,url:window.location.href,snapshot:data} : undefined;
  }
  function backToList(view:"repos"|"sessions"){
    const start = origin.current;
    if(start?.view===view){
      setFilters(start.filters);
      setRangePreset(start.range);
    } else if(view==="repos"){
      setFilters(current=>({...current,repo:[]}));
    }
    navigateToView(view);
  }
  React.useLayoutEffect(()=>{
    const start = origin.current;
    const detail = activeView==="repoDetail"||activeView==="sessionDetail";
    // Avoid briefly rendering the scoped detail result in a paginated list.
    if(start?.view===activeView && start.query===query && loaded.current?.query!==query){
      setData(start.snapshot);
      loaded.current=null;
    }
    window.scrollTo(0,start?.view===activeView?start.y:0);
    if(!detail) origin.current=undefined;
    setMenuOpen(false);
  },[activeView]);
  const openSessionsWithSearch = React.useCallback((search: string) => {
    setSessionSearchIntent({ search, key: Date.now() });
    setActiveView("sessions");
  }, []);
  const clearSessionSearchIntent = React.useCallback(() => {
    setSessionSearchIntent(null);
  }, []);
  function openSession(sessionId:string, initialTab:SessionDetailTab="overview"){
    rememberList("sessions");
    setSelectedSessionId(sessionId);
    setSessionDetailInitialTab(initialTab);
    setActiveView("sessionDetail");
  }
  function openRepo(repoId:string){
    rememberList("repos");
    setSelectedRepo(repoId);
    setFilters((current) => ({ ...current, repo: [repoId] }));
    setActiveView("repoDetail");
  }

  const savedPricing = data?.pricing.models;
  const pricingEdited = React.useMemo(() => pricingDraft && savedPricing ? changedPricingModels(pricingDraft, savedPricing) : [], [pricingDraft, savedPricing]);
  const hasUnsavedPricing = pricingEdited.length > 0 && !demoNow;
  React.useEffect(() => {
    if (!hasUnsavedPricing) return;
    // Browser reloads and tab closes ask before discarding unsaved pricing edits.
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsavedPricing]);

  function exploreModel(id:string) {
    setFilters(current=>({...current,model:[id]}));
    navigateToView("models");
  }
  const agentActions = {
    onAgent:(client:Session["sourceClient"],view:ViewKey)=>{
      setFilters(current=>({...current,source:[client]}));
      navigateToView(view);
    },
    onSession:openSession,
    onRepo:(repo:string,client:Session["sourceClient"])=>{
      setFilters(current=>({...current,source:[client]}));
      openRepo(repo);
    },
    onAll:()=>navigateToView("agents"),
  };
  return (
    <main className={`app-shell ${dense?"dense":""} ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
      <aside className="sidebar" onKeyDown={event=>{if (event.key==="Escape" && menuOpen) {setMenuOpen(false); menuButton.current?.focus();}}}>
        <div className="brand-lockup">
          <div className="brand-mark">
            <ChartNoAxesCombined className="h-6 w-6" aria-hidden />
          </div>
          <div className="brand-text">
            <h1>RepoSpend</h1>
            <p>{demoNow ? "Middle-earth demo" : "Local analytics"}</p>
          </div>
          <button ref={menuButton} type="button" aria-controls="primary-nav" aria-expanded={menuOpen} className="button mobile-menu" onClick={()=>setMenuOpen(open=>!open)}>{menuOpen?"Close menu":"Menu"}</button>
          <button
            className="sidebar-toggle"
            type="button"
            onClick={() => setSidebarCollapsed((value) => !value)}
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" aria-hidden /> : <PanelLeftClose className="h-4 w-4" aria-hidden />}
          </button>
        </div>

        <nav id="primary-nav" className={`sidebar-nav ${menuOpen ? "is-open" : ""}`} aria-label="Primary">
          <NavButton icon={<LayoutDashboard />} label="Overview" active={activeView === "dashboard"} onClick={() => navigateToView("dashboard")} />
          <NavButton icon={<BatteryMedium />} label="Capacity" active={activeView === "capacity"} onClick={() => navigateToView("capacity")} />
          <span className="nav-caption">Analysis</span>
          <NavButton icon={<Bot />} label="Agents" active={activeView==="agents"} onClick={()=>navigateToView("agents")} />
          <NavButton icon={<FolderGit2 />} label="Repos / folders" active={activeView === "repos" || activeView === "repoDetail"} onClick={() => activeView==="repoDetail"?backToList("repos"):navigateToView("repos")} />
          <NavButton icon={<BrainCircuit />} label="Models" active={activeView === "models"} onClick={() => navigateToView("models")} />
          <NavButton icon={<Terminal />} label="Sessions" active={activeView === "sessions" || activeView === "sessionDetail"} onClick={() => activeView==="sessionDetail"?backToList("sessions"):navigateToView("sessions")} />
          <span className="nav-caption">Optimisation</span>
          <NavButton icon={<Sparkles />} label="Efficiency" active={activeView==="efficiency"} onClick={()=>navigateToView("efficiency")} />
          <NavButton icon={<FlaskConical />} label="Cost lab" active={activeView === "costLab"} onClick={() => navigateToView("costLab")} />
          <NavButton icon={<Gauge />} label="Diagnostics" active={diagnostic} onClick={() => navigateToView("insights")} badge={data && data.health.attentionCount > 0 ? compactNumber(data.health.attentionCount) : undefined} badgeLabel="data quality items needing attention" />
          <NavButton icon={<Settings />} label="Settings" active={activeView === "settings"} onClick={() => navigateToView("settings")} />
        </nav>

        <div className="sidebar-status">
          <span className="status-dot" />
          <div>
            <div>Read-only</div>
            <span>{data?.appVersion ? `v${data.appVersion} · ${demoNow ? "demo" : "local sources"}` : demoNow ? "demo" : "local sources"}</span>
          </div>
          {!demoNow && activeView !== "capacity" && <button className="icon-button" onClick={standalone ? refetchDashboard : rescanLocalLogs} title="Refresh" aria-label="Refresh local scan" type="button">
            <RefreshCw className="h-4 w-4" aria-hidden />
          </button>}
        </div>
      </aside>

      <section className="content-shell">
        <PageHeader
          tools={searchData && <ViewTools key={preferenceVersion} data={searchData} compact={dense} toggle={()=>{
            setDense(!dense);
            try{localStorage.setItem(preferenceKey("repospend.dense"),String(!dense))}catch{/* optional */}
          }} canSave={filterBarVisible && activeView!=="repoDetail"} onRestore={path=>{
            history.pushState(null,"",path);
            window.dispatchEvent(new PopStateEvent("popstate"));
          }} onSession={openSession} onRepo={openRepo} onModel={id=>{setFilters(current=>({...current,model:[id]}));navigateToView("models")}}
          onNeedSessions={lightView && !dataMatchesScope ? loadSearchResults : undefined} sessionsStatus={searchStatus}/>}
          view={activeView}
          scannedAt={(data ?? filterOptionsData ?? shellData)?.scan.lastScannedAt}
          filterNotice={hiddenFilterNotice}
          onRefresh={standalone ? refetchDashboard : rescanLocalLogs}
          onResetFilters={() => {
            setRangePreset("last7");
            setFilters({ source: [], sourceApp: [], repo: [], model: [], ...presetRange("last7") });
            if (activeView === "repoDetail") {
              setSelectedRepo(null);
              setActiveView("repos");
            }
          }}
        />
        {demoNow && <DemoBanner />}
        {diagnostic && <nav className="diagnostic-nav" aria-label="Diagnostics">
          {diagnosticViews.map(item=>{
            // Tab counts make the sidebar badge traceable to the tab that raised it.
            const tabCount = !data ? 0 : item.id==="insights" ? data.health.attentionCount : item.id==="commands" ? data.sessions.filter(sessionNeedsCommandReview).length : 0;
            return <button type="button" key={item.id} aria-current={activeView===item.id?"page":undefined} aria-label={tabCount ? `${item.label}, ${tabCount} ${item.id==="insights" ? "needing attention" : "sessions with command issues"}` : undefined} onClick={()=>navigateToView(item.id)}>{item.label}{tabCount ? <strong className="nav-badge">{compactNumber(tabCount)}</strong> : null}</button>;
          })}
        </nav>}
        {filterBarVisible ? (
          <FiltersBar
            filters={filters}
            setFilters={setFilters}
            rangePreset={rangePreset}
            setRangePreset={setRangePreset}
            rtkOnly={activeView === "rtk"}
            sources={sourceOptions}
            sourceApps={appOptions}
            repos={publicDemo && activeView === "repoDetail"
              ? repoOptions.filter(option => pages.some(page => page.path === "/repos" + option.value))
              : repoOptions}
            models={modelOptions}
            repoNavigationMode={activeView === "repoDetail"}
            selectedRepo={selectedRepo}
            onRepoNavigate={(repo) => openRepo(repo)}
            onRepoAll={() => {
              setSelectedRepo(null);
              setFilters((current) => ({ ...current, repo: [] }));
              setActiveView("repos");
            }}
          />
        ) : null}
        {!standalone && !lightView && !error && loading && (data || activeView !== "costLab") ? data ? <p className="scope-note" role="status">Updating local usage… Previous results remain visible.</p> : <LoadingState compact={false} data={null} /> : null}

        {!standalone && error ? <ErrorState message={error} onRetry={rescanLocalLogs} /> : null}
        {!error && activeView === "dashboard" && !loading && data && data.sessions.length === 0 ? (
          <div className="mt-4 space-y-4">
            <ComparePeriod key={query+":"+refreshNonce} data={data} query={query} filters={filters}/>
            <DataHealthCard data={data} onOpenSettings={() => navigateToView("settings")} />
            <EmptyState data={data} onRefresh={rescanLocalLogs} filters={filters} clear={()=>{
              setRangePreset("all");
              setFilters({ source: [], sourceApp: [], repo: [], model: [], from: "", to: "" });
            }} />
          </div>
        ) : null}

        {!error && data && activeView === "settings" ? (
          <SettingsPage
            data={data}
            draft={pricingDraft ?? data.pricing.models}
            setDraft={(next) => {
              setPricingDraft(nextPricingDraft(next, data.pricing.models, pricingSaving));
              // A save error stays only while its edits are unsaved; reverting to the saved table retires it.
              const reverted = changedPricingModels(next, data.pricing.models).length === 0;
              setPricingFeedback((current) => current?.tone === "success" || (current?.tone === "error" && reverted) ? null : current);
            }}
            pricingEdited={pricingEdited}
            pricingSaving={pricingSaving}
            pricingFeedback={pricingFeedback}
            status={pricingStatus}
            filterSortMode={filterSortMode}
            setFilterSortMode={setFilterSortMode}
            displaySettings={displaySettings}
            setDisplaySettings={updateDisplaySettings}
            onSave={async () => {
              const submitted = pricingDraft;
              if (!submitted || pricingSaving || demoNow) return;
              setPricingSaving(true);
              setPricingFeedback({ tone: "info", text: "Saving local pricing…" });
              try {
                const saved = await savePricing(submitted);
                // Functional updates: a dashboard refresh may have landed while the save was in flight.
                setData((current) => current ? { ...current, pricing: saved } : current);
                // Edits typed during the save stay as a newer draft instead of being wiped.
                setPricingDraft((current) => current === submitted ? null : current);
                setPricingFeedback({ tone: "success", text: `Saved to ${shortPath(saved.path ?? "local pricing file")}. Cost estimates are refreshing.` });
                refetchDashboard();
              } catch (saveError) {
                setPricingFeedback({ tone: "error", text: `Pricing was not saved${saveError instanceof Error && saveError.message ? ` (${saveError.message})` : ""}. Your edits are kept; try again.` });
              } finally {
                setPricingSaving(false);
              }
            }}
            onReset={() => {
              setPricingDraft(null);
              setPricingFeedback({ tone: "info", text: "Discarded unsaved edits." });
            }}
            onSaveConfig={async (nextConfig) => {
              setPricingStatus("Saving local source settings...");
              const saved = await saveConfig(nextConfig);
              setData({ ...data, config: saved.config, configPath: saved.path });
              setPricingStatus(`Saved source settings to ${saved.path}. Refreshing local scan...`);
              refetchDashboard();
            }}
            onClearLocalData={async () => {
              setPricingStatus("Clearing RepoSpend local data...");
              const result = await clearLocalData();
              // Saved overrides are gone, so an old draft or save message must not bring them back.
              setPricingDraft(null);
              setPricingFeedback(null);
              try {
                window.localStorage.removeItem(preferenceKey("repospend.filterSortMode"));
                window.localStorage.removeItem(preferenceKey("repospend.displaySettings.v2"));
                window.localStorage.removeItem(preferenceKey("repospend.savedViews.v1"));
                window.localStorage.removeItem(preferenceKey("repospend.dense"));
                window.localStorage.removeItem(preferenceKey("repospend.charts"));
                window.localStorage.removeItem(preferenceKey("repospend.columns"));
                window.localStorage.removeItem(preferenceKey("repospend.columns.v2"));
                window.localStorage.removeItem(costLabChoiceKey);
              } catch {
                // Local browser preferences are optional.
              }
              resetPreferences();
              setDense(false);
              setChartsOpen(false);
              setFilterSortMode(readFilterSortMode());
              setDisplaySettings(readDisplaySettings());
              setPricingStatus(`${result.removed ? "Removed" : "No local data found at"} ${result.path}. Refreshing local scan...`);
              refetchDashboard();
            }}
            onClearParseCache={async () => {
              setPricingStatus("Clearing RepoSpend parse cache...");
              const result = await clearParseCache();
              setPricingStatus(`${result.removed ? "Removed parse cache at" : "No parse cache found at"} ${result.path}. Refreshing full scan...`);
              refetchDashboard();
            }}
            onReviewUnpricedSessions={() => openSessionsWithSearch("cannot be priced")}
            onRescan={rescanLocalLogs}
          />
        ) : null}

        {!error && data && activeView === "insights" ? <InsightsPage data={data} onNavigate={navigateToView} onReviewUnpricedSessions={() => openSessionsWithSearch("cannot be priced")} onOpenSessionsWithSearch={openSessionsWithSearch} /> : null}

        {!error && data && (["agents", "repos", "repoDetail", "models", "sessions", "sessionDetail"].includes(activeView)) &&
          <div className="mt-4"><CapacityStrip onOpen={()=>navigateToView("capacity")} /></div>}

        {!error && data && (activeView==="sessions" || (activeView==="sessionDetail" && origin.current?.view==="sessions")) ? (
          <div hidden={activeView!=="sessions"}><SessionsPage
            data={origin.current?.view==="sessions" && (activeView==="sessionDetail" || origin.current.query===query)?origin.current.snapshot:data}
            displaySettings={displaySettings}
            setDisplaySettings={updateDisplaySettings}
            onOpenSession={openSession}
            searchIntent={sessionSearchIntent}
            onSearchIntentConsumed={clearSessionSearchIntent}
          /></div>
        ) : null}

        {!error && data && activeView === "sessionDetail" ? (
          <SessionDetailPage
            session={findSessionById(data, selectedSessionId) ?? findSessionById(filterOptionsData ?? data, selectedSessionId)}
            initialTab={sessionDetailInitialTab}
            onBack={() => backToList("sessions")}
          />
        ) : null}

        {!error && data && activeView === "agents" && <div className="mt-4 space-y-4"><AgentPanel data={data} {...agentActions}/></div>}

        {!error && data && (activeView==="repos" || ((activeView==="repoDetail" || activeView==="sessionDetail") && origin.current?.view==="repos")) ? <div hidden={activeView!=="repos"}><ReposPage data={origin.current?.view==="repos" && (activeView!=="repos" || origin.current.query===query)?origin.current.snapshot:data} onSelectRepo={openRepo} selectedRepo={selectedRepo} displaySettings={displaySettings} setDisplaySettings={updateDisplaySettings} /></div> : null}

        {!error && data && activeView === "repoDetail" ? (
          <RepoDetailPage
            data={data}
            selectedRepo={selectedRepo}
            dateRangeLabel={rangeLabel(rangePreset, filters)}
            pageSize={displaySettings.tablePageSize}
            onBack={() => backToList("repos")}
            onOpenSession={openSession}
          />
        ) : null}

        {!error && data && activeView === "models" ? (
          <ModelsPage
            data={data}
            displaySettings={displaySettings}
            setDisplaySettings={updateDisplaySettings}
            onOpenRepo={openRepo}
            onOpenSession={openSession}
            onFilterModel={(modelId) => setFilters((current) => ({ ...current, model: [modelId] }))}
          />
        ) : null}

        {/* Cost lab has its own report, so it never waits for the dashboard. Only the Value Index counts need it. */}
        {activeView === "costLab" ? <CostLabPage initialSection={labSection} activity={data && dataMatchesScope ? data.agentActivity ?? [] : null} query={query} refreshKey={refreshNonce} onOpenSession={openSession} /> : null}

        {!error && data && activeView === "commands" ? <AgentFrictionPage data={data} onOpenRepo={openRepo} onOpenSession={openSession} displaySettings={displaySettings} setDisplaySettings={updateDisplaySettings} /> : null}

        {activeView === "capacity" && <Capacity />}
        {activeView === "efficiency" && <Efficiency onOpenSession={openSession} generation={refreshNonce} query={query} />}
        {activeView === "rtk" && <>
          <Reductions onRepo={repo=>setFilters(current=>({...current,repo:[repo]}))} onRefresh={refetchDashboard} generation={refreshNonce} query={query} unavailable={<RtkInstallGuide />} />
          <GlobalRtk displaySettings={displaySettings} />
        </>}

        {!error && data && data.sessions.length > 0 && activeView === "dashboard" ? (
          <div className="mt-4 space-y-4">
            <OverviewKpis data={data} onOpenRepo={openRepo} />
            {publicDemo ? <nav aria-label="Demo journeys" className="review-controls text-sm">
              <strong>Try this week</strong>
              <a className="text-button" href="/repos/demo/middle-earth/one-ring-infra">Trace a repo to its sessions →</a>
              <button className="text-button" onClick={() => navigateToView("costLab")}>Compare rates in Cost lab →</button>
              <button className="text-button" onClick={() => navigateToView("capacity")}>Check resets in Capacity →</button>
              <button className="text-button" onClick={() => {
                navigateToView("costLab");
                setLabSection("Weekly changes");
              }}>Preview a Weekly report →</button>
            </nav> : <div className="review-controls text-sm">
              <span>Start with a repository, then open a session to see what drove its usage.</span>
              {["Weekly changes","Value Index"].map(name=><button key={name} className="text-button" onClick={()=>{
                navigateToView("costLab"); setLabSection(name);
              }}>{name === "Weekly changes" ? "Weekly report →" : "Compare model value →"}</button>)}
            </div>}
            {!loading && <ComparePeriod key={query+":"+refreshNonce} data={data} query={query} filters={filters}/>}
            <CapacityStrip onOpen={()=>navigateToView("capacity")} />
            <div className="panel chart-options">
              <div className="display-control-row">
                <Select
                  icon={<Calculator />}
                  label="Chart metric"
                  value={metric}
                  onChange={(value) => setMetric(value as MetricKey)}
                  options={metricOptions}
                />
                <LimitSelect
                  label="Rows per ranking"
                  value={displaySettings.chartGroupLimit}
                  options={chartLimitOptions}
                  onChange={(value) => updateDisplaySettings({ chartGroupLimit: value })}
                />
              </div>
            </div>

            <div className="overview-chart-stack">
              <MetricTimelinePanel data={data} metric={metric} />

              <div className="rank-grid">
                <Rankings data={data} metric={metric} onPick={openRepo}/>
                <Rankings data={data} metric={metric} models onPick={exploreModel}/>
              </div>
              <details className="panel more-charts" open={chartsOpen} onToggle={event=>{
                const open=event.currentTarget.open;
                setChartsOpen(open);
                try {localStorage.setItem(preferenceKey("repospend.charts"),open?"open":"closed");} catch { /* optional */ }
              }}><summary>Compare models and repositories</summary><div className="overview-chart-pair">
                <ChartPanel title={`Models: ${metricLabel(metric)}`} className="overview-chart-panel">
                  <ResponsiveContainer width="100%" height={284}>
                    <BarChart data={groupUsageForChart(data.models, metric, displaySettings.chartGroupLimit)} layout="vertical" margin={{ left: 16, right: 16 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.14)" />
                      <XAxis type="number" tickFormatter={(value) => metricTick(metric, Number(value))} tick={{ fill: "#94a3b8" }} />
                      <YAxis dataKey="label" type="category" width={170} tickFormatter={(value) => compactModelLabel(String(value))} tick={{ fontSize: 12, fill: "#94a3b8" }} />
                      <Tooltip contentStyle={chartTooltipStyle} labelStyle={chartTooltipLabelStyle} itemStyle={chartTooltipItemStyle} formatter={(value) => tooltipMetric(metric, Number(value))} />
                      <Bar shape={drillBar(exploreModel,metric)} isAnimationActive={false} dataKey={metric} name={metricLabel(metric)} fill="#6d5dfc" minPointSize={positiveBarMinPointSize} />
                    </BarChart>
                  </ResponsiveContainer>
                </ChartPanel>

                <ChartPanel title={`${metricLabel(metric)} by repo`} className="overview-chart-panel">
                  <ResponsiveContainer width="100%" height={284}>
                    <BarChart data={groupUsageForChart(data.repos, metric, displaySettings.chartGroupLimit)} margin={{ left: 8, right: 8, bottom: 48 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.14)" />
                      <XAxis dataKey="label" angle={-30} textAnchor="end" height={70} tick={{ fontSize: 12, fill: "#94a3b8" }} />
                      <YAxis tickFormatter={(value) => metricTick(metric, Number(value))} width={62} tick={{ fill: "#94a3b8" }} />
                      <Tooltip contentStyle={chartTooltipStyle} labelStyle={chartTooltipLabelStyle} itemStyle={chartTooltipItemStyle} formatter={(value) => tooltipMetric(metric, Number(value))} />
                      <Bar shape={drillBar(openRepo,metric)} isAnimationActive={false} dataKey={metric} name={metricLabel(metric)} minPointSize={positiveBarMinPointSize}>
                        {groupUsageForChart(data.repos, metric, displaySettings.chartGroupLimit).map((repo) => (
                          <Cell key={repo.id} fill={stableEntityColor(repo.id)} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </ChartPanel>
              </div></details>
            </div>

            <AgentPanel data={data} compact {...agentActions}/>
            <TopActionsCard data={data} onNavigate={navigateToView} onOpenRepo={openRepo} onOpenSession={openSession} />

            <WasteSignalsSection data={data} onOpenSession={openSession} onOpenSessions={() => navigateToView("sessions")} />
            <details className="panel more-charts"><summary>Repository table and folder details</summary>
            <TopRepositoriesSection data={data} onOpenRepos={() => navigateToView("repos")} onOpenRepo={openRepo} pageSize={displaySettings.tablePageSize} />
            </details>
            <details className="panel more-charts"><summary>Provider breakdown and usage details</summary>
              <SecondaryMetrics summary={data.summary} />
              <SourceBreakdownPanel data={data} />
            </details>
          </div>
        ) : null}
        {demoPage && <DemoGuide page={demoPage} pages={pages} rangeSearch={buildRangeSearch(rangePreset, filters)} inRange={id => Boolean(filterOptionsData && findSessionById(filterOptionsData, id))} />}
      </section>
    </main>
  );
}

function FiltersBar({
  rtkOnly,
  filters,
  setFilters,
  rangePreset,
  setRangePreset,
  sources,
  sourceApps,
  repos,
  models,
  repoNavigationMode = false,
  selectedRepo,
  onRepoNavigate,
  onRepoAll,
}: {
  filters: Filters;
  setFilters: (filters: Filters) => void;
  rangePreset: RangePreset;
  setRangePreset: (preset: RangePreset) => void;
  sources: PickerOption[];
  sourceApps: PickerOption[];
  repos: PickerOption[];
  models: PickerOption[];
  rtkOnly?: boolean;
  repoNavigationMode?: boolean;
  selectedRepo?: string | null;
  onRepoNavigate?: (repo: string) => void;
  onRepoAll?: () => void;
}) {
  const [expanded,setExpanded]=React.useState(false);
  const toggleFilter = (key: "source" | "sourceApp" | "repo" | "model", value: string) => {
    if (key === "repo" && repoNavigationMode) {
      if (!value) {
        onRepoAll?.();
      } else {
        onRepoNavigate?.(value);
      }
      return;
    }
    setFilters({ ...filters, [key]: toggleFilterValue(filters[key], value) });
  };
  const resetFilters = () => {
    setRangePreset("last7");
    setFilters({ source: [], sourceApp: [], repo: [], model: [], ...presetRange("last7") });
    if (repoNavigationMode) onRepoAll?.();
  };
  const updatePreset = (preset: RangePreset) => {
    setRangePreset(preset);
    if (preset !== "custom") {
      setFilters({ ...filters, ...presetRange(preset) });
    } else if (publicDemo) {
      // Match the calendar days shown in Custom and shared by demo links.
      setFilters({ ...filters, from: dateInputValue(filters.from), to: dateInputValue(filters.to) });
    }
  };
  const displayedFilters = repoNavigationMode && selectedRepo ? { ...filters, repo: [selectedRepo] } : filters;
  // RTK history only supports date and repository scope, so it keeps the shared bar without the filter drawer.
  if (rtkOnly) return <div className="panel focus-filters">
    <div className="scope-row">
      <DateRangePicker value={rangePreset} onChange={updatePreset} />
      {filters.repo.length>0&&<button className="button" type="button" onClick={()=>setFilters({...filters,repo:[]})}>Clear {count(filters.repo.length, "repository filter")}</button>}
    </div>
    {rangePreset==="custom" && <div className="mt-3 grid gap-3 md:grid-cols-2">
      <DateInput label="From" value={dateInputValue(filters.from)} onChange={value=>setFilters({...filters,from:value})} />
      <DateInput label="To" value={dateInputValue(filters.to)} onChange={value=>setFilters({...filters,to:value})} />
    </div>}
  </div>;
  return (
    <div className="panel focus-filters">
      <div className="scope-row">
        <DateRangePicker value={rangePreset} onChange={updatePreset} />
        <button type="button" className="button" aria-expanded={expanded} aria-controls="more-filters" onClick={()=>setExpanded(!expanded)}><Filter className="h-4 w-4" aria-hidden/> Filters {hasNonDateFilters(filters) ? "("+[...filters.repo,...filters.model,...filters.source,...filters.sourceApp].length+")":""}</button>
      </div>
      <div id="more-filters" hidden={!expanded}><div className="filter-grid">
        <FilterDropdown icon={<Bot />} iconKind="source" label="AI providers" values={filters.source} onChange={(value) => toggleFilter("source", value)} options={sources} />
        <FilterDropdown icon={<LayoutPanelTop />} iconKind="app" label="Apps / surfaces" values={filters.sourceApp} onChange={(value) => toggleFilter("sourceApp", value)} options={sourceApps} collapsedLimit={8} />
        <FilterDropdown icon={<FolderGit2 />} iconKind="repo" label="Repos / folders" values={repoNavigationMode && selectedRepo ? [selectedRepo] : filters.repo} onChange={(value) => toggleFilter("repo", value)} options={repos} collapsedLimit={12} />
        <FilterDropdown icon={<BrainCircuit />} iconKind="model" label="Model" values={filters.model} onChange={(value) => toggleFilter("model", value)} options={models} collapsedLimit={10} align="end" />
      </div></div>
      {rangePreset === "custom" ? (
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <DateInput label="From" value={dateInputValue(filters.from)} onChange={(value) => setFilters({ ...filters, from: value })} />
          <DateInput label="To" value={dateInputValue(filters.to)} onChange={(value) => setFilters({ ...filters, to: value })} />
        </div>
      ) : null}
      {hasNonDateFilters(filters) && <ActiveFiltersSummary
        filters={displayedFilters}
        rangePreset={rangePreset}
        sources={sources}
        sourceApps={sourceApps}
        repos={repos}
        models={models}
        onClearValue={(key, value) => {
          if (key === "repo" && repoNavigationMode) {
            onRepoAll?.();
            return;
          }
          setFilters({ ...filters, [key]: filters[key].filter((item) => item !== value) });
        }}
        onResetDate={() => {
          setRangePreset("last7");
          setFilters({ ...filters, ...presetRange("last7") });
        }}
        onResetAll={resetFilters}
      />}
    </div>
  );
}

type SearchData = Pick<ApiData, "repos" | "models" | "sessions">;
const emptySearchData: SearchData = { repos: [], models: [], sessions: [] };

function PageHeader({
  tools,
  view,
  scannedAt,
  filterNotice,
  onRefresh,
  onResetFilters,
}: {
  tools: React.ReactNode;
  view: ViewKey;
  scannedAt: string | undefined;
  filterNotice?: string | null;
  onRefresh: () => void;
  onResetFilters: () => void;
}) {
  const meta = diagnosticViews.some(item=>item.id===view) ? {title:"Diagnostics",subtitle:viewMeta[view].subtitle} : viewMeta[view];
  return (
    <header className="page-header">
      <div className="page-title-lockup">
        <span className="page-title-icon">{React.cloneElement(viewIcons[view], { className: "h-5 w-5", "aria-hidden": true })}</span>
        <div>
          <h2>{meta.title}</h2>
          <p>{meta.subtitle}</p>
          {filterNotice ? (
            <div className="page-filter-notice" aria-label="Current dashboard filters">
              <span>{filterNotice}</span>
              <button className="text-button" type="button" onClick={onResetFilters}>Reset</button>
            </div>
          ) : null}
        </div>
      </div>
      <div className="page-header-actions">
        {!demoNow && view !== "rtk" && view !== "capacity" && <div className="page-header-badge" title={scannedAt ? `Last scanned ${formatDateTime(scannedAt)}` : "Waiting for first scan"}>
          <span className="status-dot" />
          {scannedAt ? `Last scan ${formatDateTime(scannedAt)}` : "Local-first · no telemetry"}
        </div>}
        {tools}
        {!demoNow && view !== "capacity" && <button className="icon-button" onClick={onRefresh} title="Refresh local scan" aria-label="Refresh local scan" type="button">
          <RefreshCw className="h-4 w-4" aria-hidden />
        </button>}
      </div>
    </header>
  );
}

function NavButton({ icon, label, active, onClick, badge, badgeLabel = "needing attention" }: { icon: React.ReactElement; label: string; active: boolean; onClick: () => void; badge?: string | undefined; badgeLabel?: string }) {
  return (
    <button aria-current={active?"page":undefined} aria-label={badge ? `${label}, ${badge} ${badgeLabel}` : label} className={`nav-item ${active ? "active" : ""}`} onClick={onClick} type="button">
      {React.cloneElement(icon, { className: "h-4 w-4" })}
      <span>{label}</span>
      {badge ? <strong className="nav-badge">{badge}</strong> : null}
    </button>
  );
}

type TimelineGranularity = "day" | "hour";
type TimelineRow = UsageGroup & { chartLabel: string; fullLabel: string; chartValue: number | null };

function MetricTimelinePanel({ data, metric }: { data: ApiData; metric: MetricKey }) {
  const fillId = React.useId().replace(/:/g, "");
  const timeline = React.useMemo(() => buildMetricTimeline(data, metric), [data, metric]);
  const metricName = metricLabel(metric);
  const [split, setSplit] = React.useState(() => publicDemo && window.location.hash === "#by-agent");
  React.useEffect(() => {
    if (!publicDemo) return;
    const sync = () => setSplit(window.location.hash === "#by-agent");
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  function toggleSplit() {
    setSplit(!split);
    if (publicDemo) window.history.replaceState(null, "", location.pathname + location.search + (split ? "" : "#by-agent"));
  }
  const agents = metric==="totalTokens" ? data.agentActivity ?? [] : [];
  const grouped = split && agents.length>1;
  const agentRows = React.useMemo(()=>{
    if (!grouped) return [];
    const series=agents.map(a=>({client:a.client,values:new Map(a.buckets.map(b=>[b.id,b.totalTokens]))}));
    return timeline.rows.map(row=>({...row,...Object.fromEntries(series.map(s=>[s.client,s.values.get(row.id)??0]))}));
  },[grouped,agents,timeline]);

  return (
    <ChartPanel title={timeline.title} className="overview-chart-panel timeline-chart-panel" actions={agents.length>1&&<button className="button" aria-pressed={grouped} onClick={toggleSplit}>{grouped?"Show total":"Split by agent"}</button>}>
      <div className="timeline-context-row">
        <TimelineContextItem label="Granularity" value={timeline.granularity === "hour" ? count(timeline.activeCount, "active hour") : timeline.activeCount < timeline.rows.length ? `${count(timeline.activeCount, "active day")} of ${count(timeline.rows.length, "day")}` : count(timeline.activeCount, "active day")} />
        <TimelineContextItem label="Peak" value={timeline.peak ? `${timeline.peak.fullLabel} · ${formatTimelineMetric(metric, timeline.peak.chartValue)}` : timeline.activeCount ? "Not priced" : "No activity"} />
        <TimelineContextItem label={timeline.partialRows || timeline.unpricedRows ? `Average per priced ${timeline.granularity}` : `Average per active ${timeline.granularity}`} value={formatTimelineMetric(metric, timeline.averageValue)} />
      </div>
      {timeline.partialRows || timeline.unpricedRows ? (
        <p className="timeline-coverage-note" role="note">
          Partial cost coverage: {[timeline.unpricedRows ? `${count(timeline.unpricedRows, `unpriced ${timeline.granularity}`)} shown as gaps` : "", timeline.partialRows ? `${count(timeline.partialRows, timeline.granularity)} ${timeline.partialRows === 1 ? "includes" : "include"} unpriced usage` : ""].filter(Boolean).join(" · ")}. Gaps are unknown cost, not $0.
        </p>
      ) : null}

      <ResponsiveContainer width="100%" height={timeline.sparse ? 232 : 248}>
        {grouped ? (
          <BarChart data={agentRows}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.14)" />
            <XAxis dataKey="chartLabel" tick={{fontSize:12, fill:"#94a3b8"}}/>
            <YAxis tickFormatter={(value)=>compactNumber(Number(value))} tick={{fontSize:12,fill:"#94a3b8"}}/>
            <Tooltip contentStyle={chartTooltipStyle} labelStyle={chartTooltipLabelStyle} formatter={value=>tokens(Number(value))} labelFormatter={(_,payload)=>payload?.[0]?.payload?.fullLabel??""}/>
            <Legend />
            {agents.map(a=><Bar key={a.client} name={sourceLabel(a.client)} dataKey={a.client} fill={hues[a.client]} stackId="agent" isAnimationActive={false}/>)}
          </BarChart>
        ) : timeline.sparse ? (
          <BarChart data={timeline.rows} margin={{ left: 8, right: 16, bottom: timeline.rows.length > 2 ? 34 : 10 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.14)" />
            <XAxis dataKey="chartLabel" angle={timeline.rows.length > 2 ? -18 : 0} textAnchor={timeline.rows.length > 2 ? "end" : "middle"} height={timeline.rows.length > 2 ? 62 : 36} tick={{ fontSize: 12, fill: "#94a3b8" }} />
            <YAxis tickFormatter={(value) => metricTick(metric, Number(value))} width={62} tick={{ fill: "#94a3b8" }} />
            <Tooltip filterNull={false} content={timelineTooltipContent(metric, (row) => row.fullLabel ?? "")} />
            <Bar isAnimationActive={false} dataKey="chartValue" name={metricName} radius={[5, 5, 0, 0]} minPointSize={positiveBarMinPointSize}>
              {timeline.rows.map((_, index) => (
                <Cell key={index} fill={colors[index % colors.length]} />
              ))}
            </Bar>
          </BarChart>
        ) : (
          <AreaChart data={timeline.rows} margin={{ left: 4, right: 12, top: 6, bottom: 0 }}>
            <defs>
              <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#2dd4bf" stopOpacity={0.32} />
                <stop offset="100%" stopColor="#2dd4bf" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.14)" />
            <XAxis dataKey="chartLabel" tick={{ fontSize: 12, fill: "#94a3b8" }} />
            <YAxis tickFormatter={(value) => metricTick(metric, Number(value))} width={62} tick={{ fill: "#94a3b8" }} />
            <Tooltip filterNull={false} content={timelineTooltipContent(metric, (row) => row.fullLabel ?? "")} />
            <Legend />
            <Area isAnimationActive={false} type="monotone" dataKey="chartValue" name={metricName} stroke="#2dd4bf" strokeWidth={3} fill={`url(#${fillId})`} fillOpacity={1} dot={{ r: 4, fill: "#0b1424", strokeWidth: 2 }} activeDot={{ r: 5 }} />
          </AreaChart>
        )}
      </ResponsiveContainer>
    </ChartPanel>
  );
}

function TimelineContextItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="timeline-context-item">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

type MetricTimeline = { title: string; granularity: TimelineGranularity; rows: TimelineRow[]; activeCount: number; sparse: boolean; peak: TimelineRow | undefined; averageValue: number | undefined; partialRows: number; unpricedRows: number };

function buildMetricTimeline(data: ApiData, metric: MetricKey): MetricTimeline {
  const dayRows = buildTimelineRows(data.days, metric, "day");
  const hourRows = buildTimelineRows(data.hours, metric, "hour");
  const activeDays = dayRows.filter((row) => row.sessionCount > 0).length;
  const useHours = activeDays <= 3 && hourRows.length >= 4;
  const granularity: TimelineGranularity = useHours ? "hour" : "day";
  const rows = useHours ? hourRows : dayRows;
  const active = rows.filter((row) => row.sessionCount > 0);
  const valued = active.filter((row) => row.chartValue !== null);
  const peak = [...valued].sort((a, b) => (b.chartValue ?? 0) - (a.chartValue ?? 0))[0];
  // Averages use only buckets with a value: unpriced days are unknown, not free.
  const averageValue = valued.length ? valued.reduce((sum, row) => sum + (row.chartValue ?? 0), 0) / valued.length : undefined;
  const isCost = metric === "estimatedCostUsd";
  const partialRows = isCost ? active.filter((row) => row.chartValue !== null && hasCostGap(row)).length : 0;
  const unpricedRows = isCost ? active.length - valued.length : 0;
  const title = useHours ? `${metricLabel(metric)} by active hour` : rows.length <= 3 ? `${metricLabel(metric)} by day` : `${metricLabel(metric)} over time`;
  return { title, granularity, rows, activeCount: active.length, sparse: useHours || rows.length <= 3, peak, averageValue, partialRows, unpricedRows };
}

function buildTimelineRows(groups: UsageGroup[], metric: MetricKey, granularity: TimelineGranularity): TimelineRow[] {
  const sorted = [...groups].sort((a, b) => a.id.localeCompare(b.id));
  // Hours stay active-only (the chart says so); days get empty calendar days so spacing is honest.
  const rows = granularity === "day" ? fillDayGaps(sorted, emptyUsageGroup) : sorted;
  return rows.map((group) => ({
    ...group,
    chartLabel: granularity === "hour" ? formatHourBucket(group.id, "short") : formatDayBucket(group.id, "short"),
    fullLabel: granularity === "hour" ? formatHourBucket(group.id, "long") : formatDayBucket(group.id, "long"),
    chartValue: timelineMetricValue(group, metric),
  }));
}

function emptyUsageGroup(id: string): UsageGroup {
  return { id, label: id, estimatedCostUsd: 0, knownCostSessions: 0, unknownCostSessions: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0, totalTokens: 0, sessionCount: 0, messageCount: 0, warnings: [] };
}

function timelineMetricValue(group: UsageGroup, metric: MetricKey): number | null {
  if (metric !== "estimatedCostUsd") return group[metric];
  if (group.sessionCount === 0) return 0;
  return group.knownCostSessions > 0 ? group.estimatedCostUsd ?? null : null;
}

type TimelineTooltipRow = { id?: string; fullLabel?: string; unknownCostSessions?: number; unpricedTokens?: number };

// Recharts drops null values before calling a formatter, so unpriced buckets need their own content renderer.
function timelineTooltipContent(metric: MetricKey, label: (row: TimelineTooltipRow) => string) {
  return function TimelineTooltipContent({ active, payload }: TooltipProps<ValueType, NameType>) {
    const item = payload?.[0];
    const row = item?.payload as TimelineTooltipRow | undefined;
    if (!active || !item || !row) return null;
    const [value, name] = timelineTooltip(metric, item.value, row);
    return (
      <div className="timeline-tooltip" style={{ ...chartTooltipStyle, padding: "8px 10px" }}>
        <p style={chartTooltipLabelStyle}>{label(row)}</p>
        <p style={chartTooltipItemStyle}>{name}: {value}</p>
      </div>
    );
  };
}

function timelineTooltip(metric: MetricKey, value: unknown, row: TimelineTooltipRow | undefined): [string, string] {
  if (metric !== "estimatedCostUsd") return tooltipMetric(metric, Number(value)) as [string, string];
  if (value === null || value === undefined) return ["Not priced", metricLabel(metric)];
  const unpriced = row?.unknownCostSessions ? count(row.unknownCostSessions, "unpriced session") : row?.unpricedTokens ? `${tokens(row.unpricedTokens)} unpriced` : "";
  return [`${moneyExact(Number(value))}${unpriced ? ` · partial, ${unpriced}` : ""}`, metricLabel(metric)];
}

function formatTimelineMetric(metric: MetricKey, value: number | null | undefined): string {
  if (value === null || value === undefined) return metric === "estimatedCostUsd" ? "Not priced" : "—";
  return metric === "estimatedCostUsd" ? money(value) : tokens(Math.round(value));
}

function formatDayBucket(value: string, length: "short" | "long"): string {
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, length === "short" ? { month: "short", day: "numeric" } : { dateStyle: "medium" });
}

function formatHourBucket(value: string, length: "short" | "long"): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, length === "short" ? { month: "short", day: "numeric", hour: "numeric" } : { dateStyle: "medium", timeStyle: "short" });
}

function OverviewKpis({ data, onOpenRepo }: { data: ApiData; onOpenRepo: (repoId: string) => void }) {
  const summary = data.summary;
  const hasKnownCost = summary.knownCostSessions > 0;
  const topRepo = [...data.repos].sort((a,b)=>b.totalTokens-a.totalTokens)[0];
  const gaps = data.sessions.filter((session) => unpricedTokensOf(session) > 0);
  const gapTokens = gaps.reduce((sum, session) => sum + unpricedTokensOf(session), 0);
  const emptySessions = data.sessions.filter((session) => session.estimatedCostUsd === undefined && !session.totalTokens).length;
  const costTierBadge = overviewServiceTierBadge(data);
  const items: Array<{ label: string; value: React.ReactNode; detail?: React.ReactNode; icon: React.ReactElement; strong?: boolean; help?: React.ReactNode }> = [
    {
      label: "Total Tokens",
      value: <TokenValue value={summary.totalTokens} />,
      detail: summary.skippedZeroTokenSessions > 0
        ? <span title={`${countExact(summary.sessionCount, "session")}, ${countExact(summary.skippedZeroTokenSessions, "zero-token session")} skipped`}>{count(summary.sessionCount, "session")}, {count(summary.skippedZeroTokenSessions, "zero-token session")} skipped</span>
        : <CountValue value={summary.sessionCount} noun="session" />,
      icon: <Database />,
      strong: true,
      help: (
        <MetricHelpPopover
          title="Total tokens"
          mainValue={tokens(summary.totalTokens)}
          body="Total token usage loaded from local AI provider sessions in the current dashboard filter."
          note="RepoSpend avoids overcounting cumulative Codex token checkpoints by using the final valid checkpoint per session where available."
          breakdown={[
            { label: "Input", value: tokens(summary.inputTokens) },
            { label: "Cached input", value: tokens(summary.cachedInputTokens) },
            { label: "Output", value: tokens(summary.outputTokens) },
            { label: "Reasoning", value: tokens(summary.reasoningTokens) },
            ...(unsplitTokens(summary) ? [{ label: "No input/output split", value: tokens(unsplitTokens(summary)) }] : []),
          ]}
        />
      ),
    },
    {
      label: "API-equivalent Cost",
      value: <CostValue value={summary.estimatedCostUsd} breakdown={summary} {...(hasKnownCost ? {} : { label: "Needs token split" })} />,
      detail: (
        <span className="kpi-detail-stack">
          <span>{costGapText(gapTokens, gaps.length, emptySessions)}</span>
          {costTierBadge}
        </span>
      ),
      icon: <CircleDollarSign />,
      strong: true,
      help: <CostBreakdownPopover value={summary.estimatedCostUsd} breakdown={summary} />,
    },
    {
      label: topRepo?.verified ? "Top repo by tokens" : "Top folder by tokens",
      value: topRepo ? <button className="kpi-link" type="button" onClick={() => onOpenRepo(topRepo.id)}>{topRepo.label}</button> : "No repo or folder",
      detail: topRepo ? <span><TokenValue value={topRepo.totalTokens} /> · <CostValue value={topRepo.estimatedCostUsd} breakdown={topRepo} /></span> : "No repo or folder usage in this view",
      icon: <FolderGit2 />,
      strong: true,
    },
    {
      label: "Cache read share",
      value: summary.inputTokens ? <PercentValue value={summary.cachedInputPct} /> : "—",
      detail: <span>{compactNumber(summary.cachedInputTokens)} of {compactNumber(summary.inputTokens)} input tokens</span>,
      icon: <Gauge />,
    },
  ];
  return (
    <div className="primary-kpi-grid">
      {items.map((item) => (
        <div className={`panel kpi-card ${item.strong ? "kpi-card-strong" : ""}`} key={item.label}>
          <div className="flex items-center justify-between gap-3">
            <span className="kpi-label">{item.label}{item.help}</span>
            <span className="kpi-icon">{React.cloneElement(item.icon, { className: "h-4 w-4" })}</span>
          </div>
          <div className="kpi-value">
            {item.value}
          </div>
          {item.detail ? <div className="kpi-detail">{item.detail}</div> : null}
        </div>
      ))}
    </div>
  );
}

function overviewServiceTierBadge(data: ApiData): React.ReactNode {
  const codex = data.sourceStats.find((source) => source.sourceId === "codex" && source.serviceTier);
  if (codex?.serviceTier) {
    return (
      <Badge
        label={`Codex ${serviceTierLabel(codex.serviceTier)} config`}
        title={codex.serviceTierDetail ?? "Current Codex config service tier. Historical Codex sessions do not reliably store this per session."}
        tone={serviceTierTone(codex.serviceTier)}
      />
    );
  }

  const claude = data.sourceStats.find((source) => source.sourceId === "claude" && source.serviceTier);
  if (!claude?.serviceTier) return null;
  return (
    <Badge
      label={`Claude ${serviceTierLabel(claude.serviceTier)} observed`}
      title={claude.serviceTierDetail ?? "Claude service tier observed in local usage records."}
      tone={serviceTierTone(claude.serviceTier)}
    />
  );
}

function sessionServiceTierMetadata(session: Session): React.ReactNode {
  if (session.serviceTier) {
    return (
      <Badge
        label={serviceTierLabel(session.serviceTier)}
        title={session.serviceTierDetail}
        tone={serviceTierTone(session.serviceTier)}
      />
    );
  }
  if (session.sourceClient === "codex") return "Not recorded per session";
  return "Unknown";
}

function serviceTierLabel(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return "Unknown";
  if (normalized === "mixed") return "Mixed";
  if (normalized === "fast") return "Fast";
  if (normalized === "priority") return "Priority";
  if (normalized === "standard") return "Standard";
  return normalized.split(/[-_\s]+/).filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

function serviceTierTone(value: string): BadgeTone {
  const normalized = value.trim().toLowerCase();
  return normalized === "fast" || normalized === "mixed" ? "warning" : "info";
}

function TopActionsCard({ data, onNavigate, onOpenRepo, onOpenSession }: { data: ApiData; onNavigate: (view: ViewKey) => void; onOpenRepo: (repoId: string) => void; onOpenSession: (sessionId: string, initialTab?: SessionDetailTab) => void }) {
  const actions = topDashboardActions(data);
  if (!actions.length) return null;
  return (
    <section className="panel top-actions-card">
      <div className="panel-heading">
        <div>
          <h2>Worth a look</h2>

        </div>
      </div>
      <div className="top-actions-list">
        {actions.map((action) => (
          <button
            className="top-action-row"
            key={action.label}
            type="button"
            onClick={() => {
              if (action.sessionId) onOpenSession(action.sessionId, action.sessionTab);
              else if (action.repoId) onOpenRepo(action.repoId);
              else onNavigate(action.view);
            }}
          >
            <span className={`top-action-icon top-action-${action.tone}`}>{React.cloneElement(action.icon, { className: "h-4 w-4", "aria-hidden": true })}</span>
            <span>
              <strong>{action.label}</strong>
              <small>{action.detail}</small>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function SecondaryMetrics({ summary }: { summary: Summary }) {
  const sessionsWithFileEdits = Math.max(summary.sessionCount - summary.noCodeChangeSessions, 0);
  const usefulPct = summary.sessionCount > 0 ? sessionsWithFileEdits / summary.sessionCount : 0;
  return (
    <div className="secondary-metric-grid">
      <MiniStat label="Sessions" value={<CountValue value={summary.sessionCount} noun="session" />} />
      <MiniStat label="File-edit sessions" value={<CountValue value={sessionsWithFileEdits} noun="session" />} detail={summary.sessionCount > 0 ? `${percent(usefulPct)} of sessions` : "No sessions in this view"} />
      <MiniStat label="Total input tokens" value={<TokenValue value={summary.inputTokens} />} />
      <MiniStat label="Output tokens" value={<TokenValue value={summary.outputTokens} />} />
      <MiniStat label="Reasoning tokens" value={<TokenValue value={summary.reasoningTokens} />} />
      <MiniStat
        label="Cached input %"
        value={summary.inputTokens ? <PercentValue value={summary.cachedInputPct} /> : "Unknown"}
        help={(
          <MetricHelpPopover
            title="Cached input percentage"
            mainValue={summary.inputTokens ? percent(summary.cachedInputPct) : "Unknown"}
            body="How much of the input token volume Codex reported as cached input in the current filter."
            note="Cached input can reduce API-equivalent cost depending on the local pricing table."
            breakdown={[
              { label: "Cached input", value: tokens(summary.cachedInputTokens) },
              { label: "Total input", value: tokens(summary.inputTokens) },
            ]}
          />
        )}
      />
      <MiniStat label="Files edited" value={<CountValue value={summary.fileEditCount} noun="file" />} />
      <MiniStat label="Commands run" value={<CountValue value={summary.shellCommandCount} noun="command" />} />
    </div>
  );
}

function SourceBreakdownPanel({ data }: { data: ApiData }) {
  const [tab, setTab] = React.useState<BreakdownTab>("providers");
  const rows = usageBreakdownRows(data, tab).filter((row) => row.sessionCount > 0 || row.totalTokens > 0 || row.estimatedCostUsd !== undefined);
  const tabs: Array<{ value: BreakdownTab; label: string }> = [
    { value: "providers", label: "AI providers" },
    { value: "apps", label: "Apps / surfaces" },
  ];
  return (
    <section className="panel source-breakdown-panel">
      <div className="panel-heading breakdown-heading">
        <div className="breakdown-heading-text">
          <h2>{tabs.find((item) => item.value === tab)?.label ?? "AI providers"}</h2>
          <p className="text-sm text-slate-600">Providers scanned: {data.sources.map((source) => source.label).join(", ")}</p>
        </div>
        <div className="breakdown-tabs" role="tablist" aria-label="Usage breakdown">
          {tabs.map((item) => (
            <button className={tab === item.value ? "active" : ""} key={item.value} type="button" onClick={() => setTab(item.value)}>
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <div className="source-breakdown-grid">
        {rows.map((row) => (
          <div className="source-breakdown-row" key={row.id}>
            {row.source ? <SourceBadge source={row.source} label={row.label} /> : <AppLabel app={row.iconLabel ?? row.label} surface={row.id as Session["detectedSurface"]} />}
            <MiniStat label="Sessions" value={<CountValue value={row.sessionCount} noun="session" />} />
            <MiniStat label="Tokens" value={<TokenValue value={row.totalTokens} />} />
            <MiniStat label="API-equivalent cost" value={<CostValue value={row.estimatedCostUsd} breakdown={row} />} />
            <MiniStat label="Missing token data" value={<CountValue value={row.missingTokenSessions} noun="session" />} />
          </div>
        ))}
        {!rows.length ? <p className="p-2 text-sm text-slate-600">No token-bearing usage in this breakdown for the current filter.</p> : null}
      </div>
      {data.sources.some((source) => source.id === "claude" && source.available) ? (
        <p className="source-note">Claude Code data found, but token details may be incomplete depending on local files. Cost is API-equivalent where token counts and pricing are available.</p>
      ) : null}
    </section>
  );
}

function DataHealthCard({ data, onOpenSettings }: { data: ApiData; onOpenSettings: () => void }) {
  const sourceLabels = data.sources.filter((source) => source.available).map((source) => source.label).join(", ") || "No active providers";
  const confidence = data.confidence;
  return (
    <section className="panel data-health-card">
      <div className="data-health-main">
        <div className="flex items-start gap-3">
          <Info className="mt-1 h-5 w-5 text-teal" aria-hidden />
          <div>
            <h2>Data Health</h2>
            <p>{demoNow ? "These checks cover fictional sessions only." : "Usage scans read local logs only. No telemetry, no cloud sync, no login."}</p>
          </div>
        </div>
        <button className="button" type="button" onClick={onOpenSettings}>View data sources</button>
      </div>
      <div className="data-health-grid">
        <MiniStat label="Data confidence" value={`${confidence.label} (${confidence.score}/100)`} />
        <MiniStat label="Token coverage" value={confidence.sessionCount ? <PercentValue value={confidence.tokenDataPct} /> : "No sessions"} />
        <MiniStat label="Pricing coverage" value={confidence.sessionCount ? <PercentValue value={confidence.pricingCoveragePct} /> : "No sessions"} />
        <MiniStat label="Sessions scanned" value={<CountValue value={data.scan.sessionFileCount} noun="file" />} />
        <MiniStat label="Repos / folders discovered" value={<CountValue value={data.scan.repoCount} noun="item" />} />
        <MiniStat label="Parser issues" value={data.scan.parseFailureCount ? <CountValue value={data.scan.parseFailureCount} noun="issue" /> : "No parser issues found"} />
        <MiniStat label={demoNow ? "Sample snapshot" : "Last scan"} value={formatDateTime(data.scan.lastScannedAt)} />
        <MiniStat label="AI providers" value={sourceLabels} />
      </div>
      {confidence.issues.length ? (
        <div className="confidence-issue-list compact-confidence-list">
          {confidence.issues.slice(0, 3).map((issue) => (
            <div className="confidence-issue-row" key={issue.id}>
              <Badge label={issue.tone} />
              <span>{issue.title}</span>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function TokenAccuracyCard({ data }: { data: ApiData }) {
  const stats = tokenStats(data);
  return (
    <section className="panel token-accuracy-card">
      <div className="token-accuracy-main">
        <div className="flex items-start gap-3">
          <Database className="mt-1 h-5 w-5 text-teal" aria-hidden />
          <div>
            <h2>Token Counting</h2>
            <p>Using provider-specific token records without summing repeated cumulative checkpoints.</p>
            <p className="mt-1 text-xs text-slate-500">
              Codex token_count events may be cumulative. RepoSpend avoids overcounting by using the final valid checkpoint per session when cumulative checkpoints are detected.
            </p>
          </div>
        </div>
      </div>
      <div className="token-accuracy-grid">
        <MiniStat
          label="Aggregation"
          value={stats.methodLabel}
          help={(
            <MetricHelpPopover
              title="Token aggregation method"
              mainValue={stats.methodLabel}
              body="How RepoSpend counted tokens for the sessions in this view."
              note="A token checkpoint is a Codex token_count reading captured during a session. Because these readings may be cumulative, RepoSpend prefers the final valid checkpoint instead of summing repeated readings."
              breakdown={[
                { label: "Checkpoints parsed", value: count(stats.tokenSnapshots, "checkpoint") },
                { label: "Sessions with token data", value: count(stats.sessionsWithTokenData, "session") },
                { label: "Missing token data", value: count(stats.sessionsMissingTokenData, "session") },
              ]}
            />
          )}
        />
        <MiniStat label="Confidence" value={stats.confidenceLabel} />
        <MiniStat label="Token checkpoints" value={<CountValue value={stats.tokenSnapshots} noun="checkpoint" />} />
        <MiniStat label="Sessions with token data" value={<CountValue value={stats.sessionsWithTokenData} noun="session" />} />
        <MiniStat label="Missing token data" value={<CountValue value={stats.sessionsMissingTokenData} noun="session" />} />
      </div>
    </section>
  );
}

function TopRepositoriesSection({ data, onOpenRepos, onOpenRepo, pageSize }: { data: ApiData; onOpenRepos: () => void; onOpenRepo: (repoId: string) => void; pageSize: number }) {
  const all = repoRows(data);
  const rows = all.filter(r=>r.verified).slice(0, 5);
  const folders = all.filter(r=>!r.verified);
  return (
    <section className="panel overflow-hidden">
      <div className="panel-heading">
        <div>
          <div className="flex items-center gap-2">
            <FolderGit2 className="h-4 w-4 text-teal" aria-hidden />
            <h2>Top repos / folders</h2>
          </div>
          <p className="text-sm text-slate-600">Top five verified Git repositories by API-equivalent cost. Folders are listed separately.</p>
        </div>
        <button className="button" type="button" onClick={onOpenRepos}>View all</button>
      </div>
      <div className="p-4">
        {rows.length ? <RepoTable repos={rows} onSelect={onOpenRepo} selectedRepo={null} compact pageSize={Math.min(pageSize, 5)} /> : <p className="text-sm text-slate-600">No verified Git repositories in this range.</p>}
        {!!folders.length && <details className="mt-3"><summary className="cursor-pointer text-sm">{count(folders.length,"unverified folder")} · {tokens(folders.reduce((n,r)=>n+r.totalTokens,0))}</summary><RepoTable repos={folders} onSelect={onOpenRepo} selectedRepo={null} compact pageSize={5}/></details>}
      </div>
    </section>
  );
}

function GlobalRtk({displaySettings}: {displaySettings:DisplaySettings}) {
  const [gain,setGain]=React.useState<RtkGain>();
  const [busy,setBusy]=React.useState(false);
  const [failed,setFailed]=React.useState(false);
  return <details className="panel mt-4 p-4">
    <summary className="cursor-pointer">Global RTK diagnostics · all dates and repositories</summary>
    <p className="my-3 text-sm">This optional CLI report ignores filters. Its command rankings may include oversized output and cannot be reconciled with eligible totals.</p>
    <button className="button" disabled={busy} onClick={()=>{
      setBusy(true);
      setFailed(false);
      void fetchJson<RtkGain>("/api/rtk/global").then(setGain).catch(()=>setFailed(true)).finally(()=>setBusy(false));
    }}>{busy?"Reading…":"Read global diagnostics"}</button>
    {failed && <p>Unable to read RTK.</p>}
    {gain && <RtkDashboard gain={gain} displaySettings={displaySettings} />}
  </details>;
}

function RtkDashboard({ gain, displaySettings }: { gain: RtkGain; displaySettings: DisplaySettings }) {
  const [copyStatus, setCopyStatus] = React.useState<string | null>(null);
  const topSavingsCommands = gain.rtkTopSavingsCommands ?? gain.topCommands;
  const recentActivity = gain.rtkRecentActivity ?? gain.recentCommands;
  const coverageGaps = gain.rtkCoverageGaps ?? [];
  const unhandledCommands = gain.rtkUnhandledCommands ?? [];
  const commandsProcessed = gain.rtkCommandsProcessed ?? gain.totalCommands;
  const savingsRateValue = gain.rtkSavingsRate ?? gain.savedPercent;
  const tokensSaved = gain.rtkTokensSaved ?? gain.tokensSaved;
  const averageCommandRuntime = gain.rtkAverageCommandRuntime ?? gain.averageExecTime;
  const avoidedTokens = parseTokenAmount(tokensSaved);
  const withoutRtkTokens = parseTokenAmount(gain.inputTokens) ?? ((parseTokenAmount(gain.outputTokens) ?? 0) + (avoidedTokens ?? 0) || undefined);
  const withRtkTokens = parseTokenAmount(gain.outputTokens) ?? (withoutRtkTokens !== undefined && avoidedTokens !== undefined ? Math.max(withoutRtkTokens - avoidedTokens, 0) : undefined);
  const topCommandNames = topSavingsCommands.slice(0, 3).map((command) => readableCommandName(command.command));
  const topSavingCommand = sortedRtkCommands(topSavingsCommands, { key: "saved", direction: "desc" })[0];
  const summaryItems = [
    avoidedTokens !== undefined && commandsProcessed !== undefined ? `RTK avoided about ${tokens(avoidedTokens)} across ${count(commandsProcessed, "command")}.` : undefined,
    topCommandNames.length ? `Most savings came from ${listText(topCommandNames)}.` : undefined,
    savingsRateValue !== undefined ? `Average command reduction was ${savingsRateValue.toFixed(1)}%.` : undefined,
    averageCommandRuntime ? `Average command runtime was ${averageCommandRuntime}.` : undefined,
    topSavingCommand?.command ? `Top saving command: ${readableCommandName(topSavingCommand.command)}.` : undefined,
  ].filter(Boolean);
  const recommendedActions = rtkRecommendedActions({
    gain,
    topCommand: topSavingCommand,
    commandsProcessed,
    savingsRate: savingsRateValue,
    coverageGaps,
  });

  if (!gain.available) {
    return (
      <section className="mt-4 space-y-4">
        <RtkHealthBanner gain={gain} />
        <RtkInstallGuide />
        <RtkExplainer />
        <RtkStatusSection gain={gain} />
      </section>
    );
  }

  return (
    <section className="mt-4 space-y-4">
      <RtkHealthBanner gain={gain} />
      <div className="panel overflow-hidden">
        <div className="panel-heading">
          <div>
            <h2>RTK Insights</h2>
            <p className="text-sm text-slate-600">Token savings from RTK command proxy.</p>
          </div>
        </div>
        <div className="space-y-4 p-4">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <MiniStat label="Tokens avoided" value={avoidedTokens === undefined ? tokensSaved ?? "Unknown" : <TokenValue value={avoidedTokens} />} />
            <MiniStat
              label="Average reduction"
              value={savingsRateValue === undefined ? "Unknown" : `${savingsRateValue.toFixed(1)}%`}
              help={(
                <MetricHelpPopover
                  title="Average reduction"
                  mainValue={savingsRateValue === undefined ? "Unknown" : `${savingsRateValue.toFixed(1)}%`}
                  body="RTK savings rate comes from the local rtk gain report."
                  note="This is an estimate of avoided LLM context tokens, not a billing credit or invoice adjustment."
                  breakdown={[
                    { label: "Estimated tokens saved", value: tokensSaved ?? "Unavailable" },
                    { label: "Commands processed", value: commandsProcessed === undefined ? "Unknown" : count(commandsProcessed, "command") },
                  ]}
                />
              )}
            />
            <MiniStat label="Optimised commands" value={commandsProcessed === undefined ? "Unknown" : <CountValue value={commandsProcessed} noun="command" />} />
          </div>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <RtkImpactCard withoutRtkTokens={withoutRtkTokens} withRtkTokens={withRtkTokens} avoidedTokens={avoidedTokens} savingsRate={savingsRateValue} />
        <div className="panel p-4">
          <div className="panel-inline-heading">
            <Info className="h-4 w-4 text-teal" aria-hidden />
            <h2>Plain English summary</h2>
          </div>
          {summaryItems.length ? (
            <ul className="plain-summary-list mt-3">
              {summaryItems.map((item) => <li key={item}>{item}</li>)}
            </ul>
          ) : <p className="mt-3 text-sm text-slate-600">The current local RTK report does not include enough summary data yet.</p>}
        </div>
      </div>

      <div className="panel overflow-hidden">
        <div className="panel-heading">
          <div>
            <h2>Top RTK Commands</h2>
            <p className="text-sm text-slate-600">Commands where RTK changed token volume the most.</p>
          </div>
        </div>
        <div className="p-4">
          {topSavingsCommands.length ? <RtkCommandTable commands={topSavingsCommands} pageSize={displaySettings.tablePageSize} /> : <p className="text-sm text-slate-600">No RTK command savings breakdown reported.</p>}
        </div>
      </div>

      <RtkFollowUpGrid gain={gain} actions={recommendedActions} />

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="panel overflow-hidden">
          <div className="panel-heading">
            <h2>Recent RTK Activity</h2>
            <span className="text-xs text-slate-500">Latest local RTK command history</span>
          </div>
          <div className="p-4">
            {recentActivity.length ? <RecentCommandList commands={recentActivity} /> : <p className="text-sm text-slate-600">No recent RTK activity reported.</p>}
          </div>
        </div>
        <RtkUnhandledCommands commands={unhandledCommands} />
      </div>

      <RtkExplainer />
      <RtkStatusSection gain={gain} />

      <details className="panel overflow-hidden">
        <summary className="advanced-summary">Developer details</summary>
        <div className="developer-details-actions">
          <button className="button" type="button" onClick={() => copyText(gain.raw, setCopyStatus)}>
            <Copy className="h-4 w-4" aria-hidden />
            Copy raw report
          </button>
          <button className="button" type="button" onClick={() => downloadText("repospend-rtk-report.txt", gain.raw)}>
            <Download className="h-4 w-4" aria-hidden />
            Download raw report
          </button>
          {copyStatus ? <span className="text-xs text-slate-500">{copyStatus}</span> : null}
        </div>
        <pre className="raw-output">{gain.raw}</pre>
      </details>
    </section>
  );
}

function RtkFollowUpGrid({ gain, actions }: { gain: RtkGain; actions: string[] }) {
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <RtkCoverageGaps gain={gain} />
      <RtkRecommendedActions actions={actions} />
    </div>
  );
}

function RtkStatusSection({ gain }: { gain: RtkGain }) {
  return (
    <div className="panel p-4">
      <div className="panel-inline-heading">
        <Command className="h-4 w-4 text-plum" aria-hidden />
        <h2>Diagnostics</h2>
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <MiniStat label="RTK detected" value={(gain.rtkDetected ?? gain.available) ? "Detected" : "Not detected"} />
        <MiniStat label="RTK version" value={gain.rtkVersion ?? "Unknown"} />
        <MiniStat label="Codex hook" value={rtkHookLabel(gain.rtkCodexHookStatus)} />
        <MiniStat label="Last RTK activity" value={gain.rtkLastActivityAt ? formatDateTime(gain.rtkLastActivityAt) : "Unknown"} />
        <MiniStat label="Data source" value={gain.rtkDataSource ?? "rtk gain output unavailable"} />
      </div>
      {!gain.rtkVersion ? <p className="mt-2 text-xs text-slate-500">RTK version is unavailable because the local report did not expose it or `rtk --version` could not be read.</p> : null}
      {gain.rtkCodexHookStatus === "unknown" || gain.rtkCodexHookStatus === undefined ? <p className="mt-1 text-xs text-slate-500">Codex hook status is unknown because the current local RTK report does not expose hook state.</p> : null}
    </div>
  );
}

function RtkHealthBanner({ gain }: { gain: RtkGain }) {
  const detected = gain.available && (gain.rtkDetected ?? true);
  return (
    <div className={`panel rtk-health-banner ${detected ? "rtk-health-good" : "rtk-health-critical"}`}>
      <div className="flex items-start gap-3">
        {detected ? <Info className="mt-1 h-5 w-5" aria-hidden /> : <TriangleAlert className="mt-1 h-5 w-5" aria-hidden />}
        <div>
          <h2>{detected ? "RTK detected" : "RTK is not detected"}</h2>
          <p>
            {detected
              ? "RepoSpend can read local RTK activity, so token-savings insights are available."
              : "RepoSpend cannot find RTK data on this machine. Install RTK and connect it to your AI tool to track how many tokens it saves on command output."}
          </p>
          {!detected ? <p className="mt-1 text-xs">Try running <code>rtk gain --history</code> in your terminal to confirm RTK is installed and producing a local report.</p> : null}
          {detected && gain.rtkCodexHookStatus === "unknown" ? <p className="mt-1 text-xs">Codex hook status is unknown from the current RTK report.</p> : null}
        </div>
      </div>
    </div>
  );
}

type OsPlatform = "windows" | "unix";

function detectOs(): OsPlatform {
  return navigator.userAgent.toLowerCase().includes("win") ? "windows" : "unix";
}

const rtkInitOptions: Array<{ tool: string; cmd: string }> = [
  { tool: "Claude Code / Copilot", cmd: "rtk init -g" },
  { tool: "Gemini CLI", cmd: "rtk init -g --gemini" },
  { tool: "Codex", cmd: "rtk init -g --codex" },
  { tool: "Windsurf", cmd: "rtk init --agent windsurf" },
  { tool: "Cline / Roo Code", cmd: "rtk init --agent cline" },
  { tool: "Kilo Code", cmd: "rtk init --agent kilocode" },
  { tool: "Google Antigravity", cmd: "rtk init --agent antigravity" },
  { tool: "Hermes", cmd: "rtk init --agent hermes" },
];

function RtkInstallGuide() {
  const [os, setOs] = React.useState<OsPlatform>(detectOs);
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);

  function copy(text: string, key: string) {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    }).catch(() => {});
  }

  const installCmd = os === "windows"
    ? "winget install -e --id rtk-ai.rtk"
    : "curl -fsSL https://raw.githubusercontent.com/rtk-ai/rtk/master/install.sh | sh";

  return (
    <div className="panel p-4">
      <div className="panel-inline-heading">
        <Download className="h-4 w-4 text-teal" aria-hidden />
        <h2>Install RTK</h2>
      </div>
      <p className="mt-2 text-sm text-slate-600">RTK is a single binary with no dependencies. Three steps to enable token savings tracking.</p>

      <div className="breakdown-tabs mt-3">
        <button type="button" className={os === "windows" ? "active" : ""} onClick={() => setOs("windows")}>Windows</button>
        <button type="button" className={os === "unix" ? "active" : ""} onClick={() => setOs("unix")}>macOS / Linux</button>
      </div>

      <ol className="mt-4 space-y-5">
        <li>
          <p className="text-sm font-medium text-slate-400">1. Install the binary</p>
          <div className="mt-1.5 flex items-center gap-2">
            <code className="rtk-install-cmd">{installCmd}</code>
            <button type="button" className="button shrink-0" onClick={() => copy(installCmd, "install")}>
              <Copy className="h-3.5 w-3.5" aria-hidden />
              {copiedKey === "install" ? "Copied" : "Copy"}
            </button>
          </div>
        </li>

        <li>
          <p className="text-sm font-medium text-slate-400">2. Wire up your AI tool</p>
          <div className="mt-1.5 space-y-1.5">
            {rtkInitOptions.map(({ tool, cmd }) => (
              <div key={cmd} className="rtk-init-row">
                <span className="rtk-tool-label">{tool}</span>
                <code className="rtk-install-cmd">{cmd}</code>
                <button type="button" className="button shrink-0" onClick={() => copy(cmd, cmd)}>
                  <Copy className="h-3.5 w-3.5" aria-hidden />
                  {copiedKey === cmd ? "Copied" : "Copy"}
                </button>
              </div>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-slate-500">Restart your AI tool after running the relevant command.</p>
        </li>

        <li>
          <p className="text-sm font-medium text-slate-400">3. Verify</p>
          <div className="mt-1.5 flex items-center gap-2">
            <code className="rtk-install-cmd">rtk gain</code>
            <button type="button" className="button shrink-0" onClick={() => copy("rtk gain", "verify")}>
              <Copy className="h-3.5 w-3.5" aria-hidden />
              {copiedKey === "verify" ? "Copied" : "Copy"}
            </button>
          </div>
          <p className="mt-1 text-xs text-slate-500">If you see token stats, RTK is working. Refresh this page to load your data.</p>
        </li>
      </ol>
    </div>
  );
}

function RtkExplainer() {
  return (
    <div className="panel p-4">
      <div className="panel-inline-heading">
        <Info className="h-4 w-4 text-teal" aria-hidden />
        <h2>What RTK does</h2>
      </div>
      <p className="mt-2 text-sm text-slate-600">
        RTK wraps common developer commands and compresses their output before it reaches the LLM context. RepoSpend reads local RTK activity and estimates how many tokens were avoided.
      </p>
    </div>
  );
}

function RtkImpactCard({
  withoutRtkTokens,
  withRtkTokens,
  avoidedTokens,
  savingsRate,
}: {
  withoutRtkTokens: number | undefined;
  withRtkTokens: number | undefined;
  avoidedTokens: number | undefined;
  savingsRate: number | undefined;
}) {
  const maxValue = Math.max(withoutRtkTokens ?? 0, withRtkTokens ?? 0, avoidedTokens ?? 0);
  return (
    <div className="panel p-4">
      <div className="panel-inline-heading">
        <ChartNoAxesCombined className="h-4 w-4 text-plum" aria-hidden />
        <h2>RTK Impact</h2>
      </div>
      <p className="mt-2 text-sm text-slate-600">Command output tokens before RTK compression versus the smaller output sent onward.</p>
      <div className="rtk-impact-stats">
        <MiniStat label="Before RTK" value={withoutRtkTokens === undefined ? "Unavailable" : <TokenValue value={withoutRtkTokens} />} />
        <MiniStat label="After RTK" value={withRtkTokens === undefined ? "Unavailable" : <TokenValue value={withRtkTokens} />} />
        <MiniStat label="Saved" value={avoidedTokens === undefined ? "Unavailable" : <TokenValue value={avoidedTokens} />} />
      </div>
      <div className="rtk-impact-bars">
        <RtkImpactBar label="Original command output" value={withoutRtkTokens} maxValue={maxValue} tone="before" />
        <RtkImpactBar label="RTK output sent" value={withRtkTokens} maxValue={maxValue} tone="after" />
        <RtkImpactBar label="Avoided tokens" value={avoidedTokens} maxValue={maxValue} tone="saved" />
      </div>
      <div className="rtk-impact-footer">
        <span>Reduction</span>
        <strong>{savingsRate === undefined ? "Unavailable" : `${savingsRate.toFixed(1)}%`}</strong>
      </div>
    </div>
  );
}

function RtkImpactBar({ label, value, maxValue, tone }: { label: string; value: number | undefined; maxValue: number; tone: "before" | "after" | "saved" }) {
  const width = value !== undefined && maxValue > 0 ? Math.max(2, (value / maxValue) * 100) : 0;
  return (
    <div className="rtk-impact-row">
      <div className="rtk-impact-label">
        <span>{label}</span>
        <strong>{value === undefined ? "Unavailable" : tokens(value)}</strong>
      </div>
      <div className={`rtk-impact-track rtk-impact-${tone}`}>
        {value === undefined ? null : <div style={{ width: `${Math.min(width, 100)}%` }} />}
      </div>
    </div>
  );
}

function RtkRecommendedActions({ actions }: { actions: string[] }) {
  return (
    <div className="panel p-4">
      <div className="panel-inline-heading">
        <TriangleAlert className="h-4 w-4 text-amber-400" aria-hidden />
        <h2>Recommended next actions</h2>
      </div>
      {actions.length ? (
        <ul className="action-list mt-3">
          {actions.map((action) => <li key={action}>{action}</li>)}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-slate-600">No RTK follow-up actions found from this report.</p>
      )}
    </div>
  );
}

function RtkCoverageGaps({ gain }: { gain: RtkGain }) {
  const gaps = gain.rtkCoverageGaps ?? [];
  return (
    <div className="panel overflow-hidden">
      <div className="panel-heading">
        <div>
          <h2>RTK Coverage Gaps</h2>
          <p className="text-sm text-slate-600">Commands found by local <code>rtk discover --all --since 7</code> that could be routed through RTK.</p>
        </div>
        <span className="text-xs text-slate-500">{gain.rtkDiscoverSummary ?? "Local discovery"}</span>
      </div>
      <div className="p-4">
        {gaps.length ? (
          <div className="table-wrap">
            <table className="compact-table rtk-coverage-table">
              <thead>
                <tr>
                  <th>Command</th>
                  <th>Runs</th>
                  <th>Use RTK</th>
                  <th>Saveable tokens</th>
                </tr>
              </thead>
              <tbody>
                {gaps.slice(0, 8).map((gap) => (
                  <tr key={`${gap.command}-${gap.rtkEquivalent}`}>
                    <td className="font-mono text-xs" title={gap.command}>{gap.command}</td>
                    <td>{gap.count === undefined ? "Unknown" : <CountValue value={gap.count} noun="run" />}</td>
                    <td>{gap.rtkEquivalent ?? "Unknown"}</td>
                    <td>{gap.estimatedSavings ?? "Unknown"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-slate-600">
            {gain.rtkDiscoverAvailable === false
              ? `Coverage discovery could not run locally${gain.rtkDiscoverError ? `: ${gain.rtkDiscoverError}` : "."}`
              : "No RTK coverage gaps were reported by local discovery."}
          </p>
        )}
      </div>
    </div>
  );
}

function RtkUnhandledCommands({ commands }: { commands: RtkUnhandledCommand[] }) {
  return (
    <div className="panel overflow-hidden">
      <div className="panel-heading">
        <div>
          <h2>Unhandled Commands</h2>
          <p className="text-sm text-slate-600">Commands seen locally that RTK may not optimise yet.</p>
        </div>
      </div>
      <div className="p-4">
        {commands.length ? (
          <div className="table-wrap">
            <table className="compact-table">
              <thead>
                <tr>
                  <th>Command</th>
                  <th>Runs</th>
                  <th>Example</th>
                </tr>
              </thead>
              <tbody>
                {commands.slice(0, 8).map((command) => (
                  <tr key={`${command.command}-${command.example}`}>
                    <td className="font-mono text-xs">{command.command}</td>
                    <td>{command.count === undefined ? "Unknown" : <CountValue value={command.count} noun="run" />}</td>
                    <td className="max-w-96 truncate font-mono text-xs" title={command.example}>{command.example ?? "No example"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="text-sm text-slate-600">No unhandled command suggestions were reported by local discovery.</p>}
      </div>
    </div>
  );
}

function RtkCommandTable({ commands, pageSize }: { commands: RtkCommand[]; pageSize: number }) {
  const [sort, setSort] = React.useState<{ key: RtkCommandSortKey; direction: SortDirection }>({ key: "saved", direction: "desc" });
  const sorted = React.useMemo(() => sortedRtkCommands(commands, sort), [commands, sort]);
  const pager = usePagination(sorted, pageSize);
  return (
    <div className="table-wrap">
      <table className="compact-table">
        <thead>
          <tr>
            <SortableTh label="Command" column="command" sort={sort} setSort={setSort} />
            <SortableTh label="Runs" column="count" sort={sort} setSort={setSort} />
            <SortableTh label="Tokens avoided" column="saved" sort={sort} setSort={setSort} />
            <SortableTh label="Avg reduction" column="reduction" sort={sort} setSort={setSort} />
            <SortableTh label="Avg runtime" column="runtime" sort={sort} setSort={setSort} />
          </tr>
        </thead>
        <tbody>
          {pager.items.map((command) => (
            <tr key={`${command.command}-${command.saved}-${command.time}`}>
              <td className="font-mono text-xs" title={command.command}>{readableCommandName(command.command)}</td>
              <td>{command.count === undefined ? "Unknown" : <CountValue value={command.count} noun="run" />}</td>
              <td>{command.saved ?? "Unknown"}</td>
              <td>{command.averageSavedPercent === undefined ? "Unknown" : `${command.averageSavedPercent.toFixed(1)}%`}</td>
              <td>{command.time ?? "Unknown"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <PaginationControls page={pager.page} pageCount={pager.pageCount} total={sorted.length} pageSize={pageSize} onPageChange={pager.setPage} />
    </div>
  );
}

function RecentCommandList({ commands }: { commands: string[] }) {
  return (
    <ul className="recent-rtk-list">
      {commands.map((command) => {
        const parsed = parseRecentRtkCommand(command);
        return (
          <li className="recent-rtk-item" key={command}>
            <span className="recent-rtk-time">{parsed.time ?? "Recent"}</span>
            <span className="recent-rtk-command" title={parsed.command}>{parsed.command}</span>
            <span className="recent-rtk-savings">{parsed.savings ?? "No savings reported"}</span>
          </li>
        );
      })}
    </ul>
  );
}

function RepoTable({
  repos,
  onSelect,
  selectedRepo,
  compact = false,
  pageSize,
  onPageSizeChange,
}: {
  repos: RepoRow[];
  onSelect: (repoId: string) => void;
  selectedRepo: string | null;
  compact?: boolean;
  pageSize: number;
  onPageSizeChange?: (pageSize: number) => void;
}) {
  const [sort, setSort] = React.useState<{ key: RepoSortKey; direction: SortDirection }>({ key: "cost", direction: "desc" });
  const sortedRepos = React.useMemo(() => sortRepoRows(repos, sort), [repos, sort]);
  const pager = usePagination(sortedRepos, pageSize);
  const trendAxis = React.useMemo(()=>[...new Set(repos.flatMap(r=>r.days?.map(d=>d.id)??[]))].filter(id=>!id.startsWith("unknown")).sort().slice(-30),[repos]);
  const peakTokens = repos.reduce((n,r)=>Math.max(n,r.totalTokens),1);
  return (
    <div className="table-wrap">
      <table className={`${compact ? "compact-table " : ""}repo-table table-cards`}>
        <thead>
          <tr>
            <SortableTh label="Repo / folder" column="repo" sort={sort} setSort={setSort} />
            <SortableTh label="API-equivalent cost" column="cost" sort={sort} setSort={setSort} />
            <SortableTh label="Total tokens" column="tokens" sort={sort} setSort={setSort} />
            <SortableTh label="Sessions" column="sessions" sort={sort} setSort={setSort} />
            {!compact ? <SortableTh label="Total input" column="input" sort={sort} setSort={setSort} className="col-detail" /> : null}
            {!compact ? <SortableTh label="Cached input" column="cached" sort={sort} setSort={setSort} className="col-detail" /> : null}
            {!compact ? <SortableTh label="Output" column="output" sort={sort} setSort={setSort} className="col-detail" /> : null}
            {!compact ? <SortableTh label="Reasoning" column="reasoning" sort={sort} setSort={setSort} className="col-detail" /> : null}
            <SortableTh label="Files edited" column="files" sort={sort} setSort={setSort} />
            <SortableTh label="Tokens per edit" column="roi" sort={sort} setSort={setSort} />
            {!compact ? <SortableTh label="Cache hit" column="cache" sort={sort} setSort={setSort} /> : null}
            <SortableTh label="Warnings" column="warnings" sort={sort} setSort={setSort} />
          </tr>
        </thead>
        <tbody>
          {pager.items.map((repo) => (
            // The name button is the row's keyboard target, so the cost popover is never nested inside another control.
            <tr
              key={repo.id}
              onClick={() => onSelect(repo.id)}
              className={`clickable-row ${selectedRepo === repo.id ? "selected" : ""}`}
            >
              <td className="font-medium"><button className="row-link-button" type="button" aria-current={selectedRepo === repo.id ? "true" : undefined}><RepoLabel name={repo.label} verified={repo.verified === true} /></button>{!compact && <DailyTrend days={repo.days??[]} axis={trendAxis}/>}</td>
              <td data-label="API-equivalent cost"><CostValue value={repo.estimatedCostUsd} breakdown={repo} /></td>
              <td data-label="Total tokens"><TokenValue value={repo.totalTokens} showUnit={false} /><span aria-hidden className="repo-meter" style={{width:(100*repo.totalTokens/peakTokens)+"%"}} /></td>
              <td data-label="Sessions"><CountValue value={repo.sessionCount} noun="session" showUnit={false} /></td>
              {!compact ? <td className="col-detail" data-label="Total input"><TokenValue value={repo.inputTokens} showUnit={false} /></td> : null}
              {!compact ? <td className="col-detail" data-label="Cached input"><TokenValue value={repo.cachedInputTokens} showUnit={false} /></td> : null}
              {!compact ? <td className="col-detail" data-label="Output"><TokenValue value={repo.outputTokens} showUnit={false} /></td> : null}
              {!compact ? <td className="col-detail" data-label="Reasoning"><TokenValue value={repo.reasoningTokens} showUnit={false} /></td> : null}
              <td data-label="Files edited"><CountValue value={repo.fileEditCount} noun="file" showUnit={false} /></td>
              <td data-label="Tokens per edit"><TokenIntensityValue label={repo.tokenRoiLabel} title={repo.tokenRoiTitle} /></td>
              {!compact ? <td data-label="Cache hit"><PercentValue value={repo.inputTokens ? repo.cachedInputTokens / repo.inputTokens : 0} /></td> : null}
              <td data-label="Warnings"><RepoWarningBadges warnings={repo.warnings} commandIssueCount={repo.failedCommandCount} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <PaginationControls
        page={pager.page}
        pageCount={pager.pageCount}
        total={sortedRepos.length}
        pageSize={pageSize}
        onPageChange={pager.setPage}
        {...(onPageSizeChange ? { pageSizeOptions, onPageSizeChange } : {})}
      />
    </div>
  );
}

function RepoDetail({ repo, sessions, allRepos, data, dateRangeLabel, pageSize, onOpenSession }: { repo: UsageGroup | undefined; sessions: Session[]; allRepos: RepoRow[]; data: ApiData; dateRangeLabel: string; pageSize: number; onOpenSession?: (sessionId: string) => void }) {
  const [activeTab, setActiveTab] = React.useState<RepoDetailTab>("overview");
  const [sessionSearch, setSessionSearch] = React.useState("");
  const [checkout, setCheckout] = React.useState("");
  const [quickFilter, setQuickFilter] = React.useState<RepoSessionQuickFilter | "">("");
  const [visibleColumns, setVisibleColumns] = React.useState<SessionColumnKey[]>(repoDetailSessionColumns);

  React.useEffect(() => {
    setActiveTab("overview");
    setSessionSearch("");
    setCheckout("");
    setQuickFilter("");
  }, [repo?.id]);

  if (!repo) {
    return (
      <div className="panel p-5">
        <h2 className="text-base font-semibold">Repo / folder detail</h2>
        <p className="mt-2 text-sm text-slate-600">No matching activity for this repo or folder. Widen the date range or clear filters.</p>
      </div>
    );
  }
  const row = repoRowsFromGroup(repo, sessions);
  const warnings = buildWarnings(row, sessions);
  const concentration = repoCostConcentration(row, sessions);
  const primaryIssue = primaryRepoIssue(warnings, concentration);
  const reviewSessions = topSessionsToReview(sessions, row);
  const checkouts = [...new Set(sessions.map((session) => session.worktreeRoot ?? repo.id))].sort();
  const activeCheckout = checkouts.includes(checkout) ? checkout : "";
  const checkoutSessions = activeCheckout ? sessions.filter((session) => (session.worktreeRoot ?? repo.id) === activeCheckout) : sessions;
  const filteredSessions = checkoutSessions.filter((session) => sessionMatchesSearch(session, sessionSearch) && sessionMatchesRepoQuickFilter(session, quickFilter, checkoutSessions));
  const tabs: Array<{ key: RepoDetailTab; label: string }> = [
    { key: "overview", label: "Overview" },
    { key: "sessions", label: "Sessions" },
    { key: "commands", label: "Commands" },
    { key: "metadata", label: "Metadata" },
  ];
  const commandTotals = repoCommandTotals(sessions);
  const topModel = repoModelBreakdown(sessions, row)[0];
  const warningDetails = prioritizeRepoWarningDetails(warnings.map(repoWarningDetail));
  const quickFilterOptions: Array<{ value: RepoSessionQuickFilter; label: string; count: number }> = ([
    ["expensive", "Expensive"],
    ["partial", "Partial"],
    ["longRunning", "Long-running"],
    ["commandIssues", "Command issues"],
    ["opusOnly", "Opus only"],
  ] as Array<[RepoSessionQuickFilter, string]>).map(([value, label]) => ({
    value,
    label,
    count: checkoutSessions.filter((session) => sessionMatchesRepoQuickFilter(session, value, checkoutSessions)).length,
  }));
  return (
    <div className="repo-detail-page">
      <RepoRecordHeader repo={row} dateRangeLabel={dateRangeLabel} primaryIssue={primaryIssue} topModel={topModel} commandTotals={commandTotals} />

      <div className="repo-detail-tabs" role="tablist" aria-label="Repo or folder detail sections">
        {tabs.map((tab) => (
          <button
            className={activeTab === tab.key ? "active" : ""}
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.key}
            onClick={() => setActiveTab(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === "overview" ? (
        <div className="repo-tab-body repo-basic-overview">
          <div className="repo-basic-workbench">
            <RepoAttentionCard
              repo={row}
              concentration={concentration}
              reviewSessions={reviewSessions}
              warningDetails={warningDetails}
              {...(onOpenSession ? { onOpenSession } : {})}
              onSelectTab={setActiveTab}
            />
            <RepoFactsCard concentration={concentration} topModel={topModel} warningDetails={warningDetails} onSelectTab={setActiveTab} />
          </div>
          <RepoCostTokensOverview repo={row} sessions={sessions} />
          <TopSessionsToReviewCard sessions={reviewSessions.slice(0, 4)} compact {...(onOpenSession ? { onOpenSession } : {})} />
          <RepoComparisonCard repo={row} allRepos={allRepos} />
        </div>
      ) : null}

      {activeTab === "sessions" ? (
        <div className="panel overflow-hidden">
          <div className="panel-heading">
            <div>
              <h2>Sessions</h2>
              <p className="text-sm text-slate-600">Sorted, searchable sessions for this repo or folder. Cost outliers are highlighted.</p>
            </div>
            <div className="panel-actions">
              <SessionColumnPicker columns={visibleColumns} setColumns={setVisibleColumns} />
            </div>
          </div>
          <div className="session-controls">
            <label className="search-field">
              <span className="sr-only">Search sessions</span>
              <Search className="h-4 w-4" aria-hidden />
              <input value={sessionSearch} onChange={(event) => setSessionSearch(event.target.value)} placeholder="Search sessions..." />
            </label>
            {checkouts.some((root) => root !== repo.id) ? (
              <Select
                icon={<FolderGit2 aria-hidden />}
                label="Checkout"
                value={activeCheckout}
                onChange={(value) => { setCheckout(value); setQuickFilter(""); }}
                options={[{ value: "", label: "All checkouts" }, ...checkouts.map((root) => ({
                  value: root,
                  label: root === repo.id ? "Main checkout" : shortPath(root),
                }))]}
              />
            ) : null}
            <div className="quick-filter-row">
              <button className={`quick-filter ${quickFilter === "" ? "active" : ""}`} type="button" onClick={() => setQuickFilter("")}>All <span>{checkoutSessions.length}</span></button>
              {quickFilterOptions.map(({ value, label, count: filterCount }) => (
                <button
                  className={`quick-filter ${quickFilter === value ? "active" : ""}`}
                  disabled={filterCount === 0}
                  key={value}
                  type="button"
                  onClick={() => setQuickFilter(value)}
                >
                  {label} <span>{filterCount}</span>
                </button>
              ))}
            </div>
          </div>
          {filteredSessions.length ? (
            <SessionsTable
              sessions={filteredSessions}
              pageSize={pageSize}
              {...(onOpenSession ? { onSelectSession: onOpenSession } : {})}
              visibleColumns={visibleColumns}
              compact
            />
          ) : <EmptyPanel title="No sessions matched this filter." text="Try clearing search or quick filters." />}
        </div>
      ) : null}

      {activeTab === "commands" ? <RepoCommandsTab sessions={sessions} commandTotals={commandTotals} {...(onOpenSession ? { onOpenSession } : {})} /> : null}
      {activeTab === "metadata" ? <RepoMetadataTab repo={row} sessions={sessions} data={data} /> : null}
      </div>
  );
}

function RepoRecordHeader({
  repo,
  dateRangeLabel,
  primaryIssue,
  topModel,
  commandTotals,
}: {
  repo: RepoRow;
  dateRangeLabel: string;
  primaryIssue: RepoWarningDetail | undefined;
  topModel: RepoModelSpend | undefined;
  commandTotals: RepoCommandTotals;
}) {
  const cacheReuse = repo.inputTokens ? repo.cachedInputTokens / repo.inputTokens : 0;
  return (
    <section className="repo-record-header">
      <div className="repo-record-main">
        <div className="repo-record-eyebrow">{dateRangeLabel}</div>
        <h2><RepoLabel name={repo.label} verified={repo.verified === true} /></h2>
        <p>{count(repo.sessionCount, "session")} · {count(repo.fileEditCount, "file")} edited · {tokens(repo.totalTokens)}</p>
        <p className={`repo-record-issue ${primaryIssue ? `repo-record-issue-${primaryIssue.tone}` : "repo-record-issue-good"}`}>
          {primaryIssue ? <TriangleAlert className="h-4 w-4" aria-hidden /> : <Info className="h-4 w-4" aria-hidden />}
          <span>{primaryIssue ? `${primaryIssue.title}: ${primaryIssue.detail}` : "No data-quality or command warnings in this filtered view."}</span>
        </p>
      </div>
      <dl className="repo-record-stats" aria-label="Repo summary">
        <div>
          <dt>Estimated cost</dt>
          <dd><CostValue value={repo.estimatedCostUsd} breakdown={repo} /></dd>
        </div>
        <div>
          <dt>Sessions</dt>
          <dd><CountValue value={repo.sessionCount} noun="session" /></dd>
        </div>
        <div>
          <dt>Cache reuse</dt>
          <dd><PercentValue value={cacheReuse} /></dd>
        </div>
        <div>
          <dt>Top model</dt>
          <dd>{topModel ? compactModelLabel(topModel.label) : "Unknown"}</dd>
        </div>
        <div className={commandTotals.important > 0 ? "repo-record-stat-warning" : undefined}>
          <dt>Command issues</dt>
          <dd><CountValue value={commandTotals.important} noun="issue" /></dd>
        </div>
      </dl>
    </section>
  );
}

function RepoAttentionCard({
  repo,
  concentration,
  reviewSessions,
  warningDetails,
  onOpenSession,
  onSelectTab,
}: {
  repo: RepoRow;
  concentration: RepoCostConcentration;
  reviewSessions: RepoReviewSession[];
  warningDetails: RepoWarningDetail[];
  onOpenSession?: (sessionId: string) => void;
  onSelectTab: (tab: RepoDetailTab) => void;
}) {
  const topSession = concentration.topSessions[0] ?? reviewSessions[0]?.session;
  const dataNoteCount = warningDetails.filter((warning) => warning.category === "data" || warning.category === "normalization").length;
  const pricingCount = warningDetails.filter((warning) => warning.category === "pricing").length;
  const hasReviewItems = repo.failedCommandCount > 0 || topSession || dataNoteCount > 0 || pricingCount > 0;
  return (
    <section className="repo-basic-panel repo-attention-card">
      <div className="panel-heading">
        <div>
          <h2>Needs review</h2>
          <p className="text-sm text-slate-600">The shortest path to what deserves attention in this repo or folder.</p>
        </div>
      </div>
      {hasReviewItems ? (
        <div className="repo-attention-list">
          {/* Steps are numbered from what is shown, real issues first; a clean command check is a footnote. */}
          {[
            repo.failedCommandCount > 0 && { key: "commands", tone: "attention-critical", icon: <TriangleAlert className="h-4 w-4" aria-hidden />,
              title: <>Review {count(repo.failedCommandCount, "possible failed command")}</>, detail: "Start here because command failures are the clearest friction signal.",
              action: <button className="button compact-button" type="button" onClick={() => onSelectTab("commands")}>Commands</button> },
            topSession && { key: "session", tone: concentration.extreme ? "attention-warning" : "", icon: <CircleDollarSign className="h-4 w-4" aria-hidden />,
              title: <>Open top cost session <CostValue value={topSession.estimatedCostUsd} session={topSession} /></>, detail: sessionDisplayTitle(topSession),
              action: <button className="button compact-button" type="button" onClick={() => onOpenSession?.(topSession.id)}>Open</button> },
            pricingCount > 0 && { key: "pricing", tone: "attention-warning", icon: <Calculator className="h-4 w-4" aria-hidden />,
              title: count(pricingCount, "pricing gap"), detail: "Some API-equivalent costs need token splits, model metadata, or pricing coverage.",
              action: <button className="button compact-button" type="button" onClick={() => onSelectTab("metadata")}>Details</button> },
            dataNoteCount > 0 && { key: "data", tone: "attention-info", icon: <Info className="h-4 w-4" aria-hidden />,
              title: count(dataNoteCount, "data note"), detail: "Local log caveats explain how RepoSpend interpreted this activity.",
              action: <button className="button compact-button" type="button" onClick={() => onSelectTab("metadata")}>Metadata</button> },
          ].filter((row) => !!row).map((row, index) => (
            <div key={row.key} className={`repo-attention-row ${row.tone}`}>
              <span className="attention-step">{index + 1}</span>
              {row.icon}
              <div>
                <strong>{row.title}</strong>
                <span title={row.detail}>{row.detail}</span>
              </div>
              {row.action}
            </div>
          ))}
          {repo.failedCommandCount === 0 ? <p className="detail-muted px-[14px] py-3 text-sm">No possible failed commands in this filtered view.</p> : null}
        </div>
      ) : <p className="success-state">No review items detected in this filtered view.</p>}
    </section>
  );
}

function RepoFactsCard({ concentration, topModel, warningDetails, onSelectTab }: { concentration: RepoCostConcentration; topModel: RepoModelSpend | undefined; warningDetails: RepoWarningDetail[]; onSelectTab: (tab: RepoDetailTab) => void }) {
  const dataNoteCount = warningDetails.filter((warning) => warning.category === "data" || warning.category === "normalization").length;
  const pricingCount = warningDetails.filter((warning) => warning.category === "pricing").length;
  return (
    <section className="repo-basic-panel repo-facts-card">
      <div className="repo-basic-panel-heading">
        <h2>At a glance</h2>
        <p>Useful context without opening another tab.</p>
      </div>
      <dl className="repo-facts-list">
        <div>
          <dt>Top model</dt>
          <dd>{topModel ? `${topModel.label} · ${percent(topModel.costShare)} of known cost` : "Unknown"}</dd>
        </div>
        <div>
          <dt>Top 3 sessions</dt>
          <dd>{percent(concentration.topThreeShare)} of known cost</dd>
        </div>
        <div>
          <dt>Data notes</dt>
          <dd>{dataNoteCount || pricingCount ? `${count(dataNoteCount + pricingCount, "note")}` : "None"}</dd>
        </div>
      </dl>
      {dataNoteCount || pricingCount ? (
        <button className="text-button repo-facts-link" type="button" onClick={() => onSelectTab("metadata")}>
          View local data details
        </button>
      ) : null}
    </section>
  );
}

function RepoCostTokensOverview({ repo, sessions }: { repo: RepoRow; sessions: Session[] }) {
  const modelRows = repoModelBreakdown(sessions, repo);
  const dayRows = repoDailyBreakdown(sessions, repo.days);
  const unpricedDays = dayRows.filter((row) => row.sessionCount > 0 && row.estimatedCostUsd === null).length;
  const partialDays = dayRows.filter((row) => row.estimatedCostUsd !== null && hasCostGap(row)).length;
  const topModel = modelRows[0];
  return (
    <section className="repo-overview-usage-section">
      <div className="repo-overview-section-heading">
        <h2>Cost and tokens</h2>
        <p>{repoCostDriverExplanation(repo, topModel)}</p>
      </div>
      <div className="detail-card repo-cost-summary-card">
        <div className="repo-cost-summary-main">
          <h3>Cost shape</h3>
          <p>Cached input is part of total input, so this view shows reuse as a proportion instead of adding cached tokens again.</p>
          <RepoTokenShareBar inputTokens={repo.inputTokens} cachedInputTokens={repo.cachedInputTokens} />
        </div>
        <div className="repo-cost-summary-stats">
            <MiniStat label="Estimated API-equivalent cost" value={<CostValue value={repo.estimatedCostUsd} breakdown={repo} />} />
            <MiniStat label="Total tokens" value={<TokenValue value={repo.totalTokens} />} />
            <MiniStat label="Cache reuse" value={<PercentValue value={repo.inputTokens ? repo.cachedInputTokens / repo.inputTokens : 0} />} />
            <MiniStat label="Output" value={<TokenValue value={repo.outputTokens} />} />
            <MiniStat label="Reasoning" value={<TokenValue value={repo.reasoningTokens} />} />
        </div>
      </div>
      <div className="grid gap-4 xl:grid-cols-[1.1fr_0.9fr]">
        <ChartPanel title="Estimated API-equivalent cost over time">
          {unpricedDays || partialDays ? (
            <p className="chart-coverage-note" role="note">
              Partial cost coverage: {[unpricedDays ? `${count(unpricedDays, "unpriced day")} shown as gaps` : "", partialDays ? `${count(partialDays, "day")} ${partialDays === 1 ? "includes" : "include"} unpriced usage` : ""].filter(Boolean).join(" · ")}. Gaps are unknown cost, not $0.
            </p>
          ) : null}
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={dayRows}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.14)" />
              <XAxis dataKey="id" tickFormatter={(value) => formatDayBucket(String(value), "short")} tick={{ fontSize: 12, fill: "#94a3b8" }} />
              <YAxis tickFormatter={(value) => currencyCompact(Number(value))} width={62} tick={{ fill: "#94a3b8" }} />
              <Tooltip filterNull={false} content={timelineTooltipContent("estimatedCostUsd", (row) => formatDayBucket(row.id ?? "", "long"))} />
              <Line isAnimationActive={false} type="monotone" dataKey="estimatedCostUsd" name="Estimated cost" stroke="#6d5dfc" strokeWidth={2} dot={dayRows.length <= 31 || unpricedDays > 0 ? { r: 2.5 } : false} />
            </LineChart>
          </ResponsiveContainer>
        </ChartPanel>
        <ChartPanel title="Model breakdown">
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={modelRows.slice(0, 8)} layout="vertical" margin={{ left: 16, right: 16 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.14)" />
              <XAxis type="number" tickFormatter={(value) => currencyCompact(Number(value))} tick={{ fill: "#94a3b8" }} />
              <YAxis dataKey="label" type="category" width={130} tick={{ fontSize: 12, fill: "#94a3b8" }} />
              <Tooltip contentStyle={chartTooltipStyle} labelStyle={chartTooltipLabelStyle} itemStyle={chartTooltipItemStyle} formatter={(_, name, item) => [costLabel(item.payload as RepoModelSpend), name]} />
              <Bar isAnimationActive={false} dataKey="estimatedCostUsd" name="Estimated cost" fill="#2dd4bf" minPointSize={positiveBarMinPointSize} />
            </BarChart>
          </ResponsiveContainer>
        </ChartPanel>
      </div>
      <div className="grid gap-4">
        <div className="detail-card">
          <h3>Model cost drivers</h3>
          <div className="repo-model-list">
            {modelRows.map((model) => (
              <div className="repo-model-row" key={model.id}>
                <strong>{model.label}</strong>
                <span>{costLabel(model)} · {model.estimatedCostUsd === undefined ? "share unknown" : `${percent(model.costShare)} of known repo cost`} · {count(model.sessionCount, "session")}</span>
              </div>
            ))}
            {!modelRows.length ? <p className="text-sm text-slate-600">No model breakdown is available.</p> : null}
          </div>
        </div>
      </div>
      <p className="text-xs text-slate-500">Estimated API-equivalent cost is not your actual subscription bill.</p>
    </section>
  );
}

function RepoTokenShareBar({ inputTokens, cachedInputTokens }: { inputTokens: number; cachedInputTokens: number }) {
  if (inputTokens <= 0) return <p className="repo-token-share-empty">No input token data is available for this filtered view.</p>;
  const cached = Math.min(Math.max(cachedInputTokens, 0), inputTokens);
  const uncached = Math.max(inputTokens - cached, 0);
  const cachedPct = cached / inputTokens;
  const uncachedPct = uncached / inputTokens;
  return (
    <div className="repo-token-share">
      <div className="repo-token-share-track" aria-label={`Input token split: ${percent(uncachedPct)} uncached input, ${percent(cachedPct)} cached input`}>
        <span className="repo-token-share-uncached" style={{ width: `${uncachedPct * 100}%` }} />
        <span className="repo-token-share-cached" style={{ width: `${cachedPct * 100}%` }} />
      </div>
      <div className="repo-token-share-legend">
        <span><i className="repo-token-share-dot repo-token-share-dot-uncached" />Uncached input <strong><TokenValue value={uncached} /></strong></span>
        <span><i className="repo-token-share-dot repo-token-share-dot-cached" />Cached input <strong><TokenValue value={cached} /></strong></span>
      </div>
    </div>
  );
}

function TopSessionsToReviewCard({ sessions, compact = false, onOpenSession }: { sessions: RepoReviewSession[]; compact?: boolean; onOpenSession?: (sessionId: string) => void }) {
  return (
    <div className="repo-basic-panel overflow-hidden">
      <div className="panel-heading">
        <div>
          <h2>Sessions worth opening</h2>
          <p className="text-sm text-slate-600">{compact ? `${sessions.length === 1 ? "The session" : `The ${sessions.length} sessions`} most worth opening first.` : "Picked by cost, duration, outcome, possible failed commands, and unusual token volume."}</p>
        </div>
      </div>
      <div className="repo-review-list">
        {sessions.map(({ session, reason }) => (
          <div className="repo-review-row" key={session.id}>
            <div className="repo-review-main">
              <strong title={sessionDisplayTitle(session)}>{sessionDisplayTitle(session)}</strong>
              <span>{reason}</span>
            </div>
            <div className="repo-review-metrics">
              <span><CostValue value={session.estimatedCostUsd} session={session} /></span>
              {!compact ? <span><TokenValue value={session.totalTokens} /></span> : null}
              {!compact ? <span>{formatDuration(session.durationMs)}</span> : null}
              {outcomeLabel(session.sessionOutcome) !== "Unknown" ? <OutcomeBadge outcome={session.sessionOutcome} /> : null}
              <button className="button" type="button" onClick={() => onOpenSession?.(session.id)}>
                <ExternalLink className="h-4 w-4" aria-hidden />
                Open
              </button>
            </div>
          </div>
        ))}
        {!sessions.length ? <p className="p-4 text-sm text-slate-600">No sessions in this filtered view.</p> : null}
      </div>
    </div>
  );
}

type RepoWarningCategory = "review" | "pricing" | "data" | "normalization";
type RepoWarningTone = "critical" | "warning" | "info";

type RepoWarningDetail = {
  key: string;
  title: string;
  detail: string;
  category: RepoWarningCategory;
  categoryLabel: string;
  tone: RepoWarningTone;
  actionLabel: string;
};

function primaryRepoIssue(warnings: string[], concentration: RepoCostConcentration): RepoWarningDetail | undefined {
  const details = prioritizeRepoWarningDetails(warnings.map(repoWarningDetail));
  const concentrationDetail = concentration.extreme ? repoWarningDetail("expensive_session_concentration") : undefined;
  const candidates = concentrationDetail ? [concentrationDetail, ...details] : details;
  return candidates.find((warning) => warning.category !== "normalization" && warning.tone !== "info");
}

function prioritizeRepoWarningDetails(details: RepoWarningDetail[]): RepoWarningDetail[] {
  const priority: Record<RepoWarningCategory, number> = { review: 0, pricing: 1, data: 2, normalization: 3 };
  const tonePriority: Record<RepoWarningTone, number> = { critical: 0, warning: 1, info: 2 };
  const unique = new Map<string, RepoWarningDetail>();
  details.forEach((detail) => {
    if (!unique.has(detail.key)) unique.set(detail.key, detail);
  });
  return [...unique.values()].sort((a, b) => priority[a.category] - priority[b.category] || tonePriority[a.tone] - tonePriority[b.tone] || a.title.localeCompare(b.title));
}

function repoWarningDetail(warning: string): RepoWarningDetail {
  const normalized = warning.toLowerCase();
  const normalizedText = normalized.replace(/[:_]+/g, " ");
  const fallback = {
    key: warning,
    title: capitalizeSentence(warning.replaceAll("_", " ")),
    detail: readableWarning(warning),
    category: "data" as const,
    categoryLabel: "Data caveat",
    tone: "info" as const,
    actionLabel: "Review context",
  };
  if (normalized === "unknown_request_context" || normalized.startsWith("unknown_pricing_model:")) {
    return { key: warning, title: normalized === "unknown_request_context" ? "Missing request lengths" : "Unpriced request model", detail: readableWarning(warning), category: "pricing", categoryLabel: "Pricing incomplete", tone: "warning", actionLabel: "Pricing review" };
  }
  if (normalized.startsWith("free_model:")) {
    return { ...fallback, title: "Free model", category: "pricing", categoryLabel: "Pricing note", actionLabel: "Pricing review" };
  }
  if (normalized.startsWith("local_zero:")) {
    return { ...fallback, title: "Local $0 rate", category: "pricing", categoryLabel: "Pricing note", actionLabel: "Pricing review" };
  }
  if (normalized.startsWith("inherited_pricing:")) {
    return { ...fallback, title: "Inherited rate", category: "pricing", categoryLabel: "Pricing assumption", actionLabel: "Pricing review" };
  }
  if (normalized === "codex_cumulative_checkpoint_without_request_detail") {
    return { ...fallback, title: "Incomplete Codex coverage", tone: "warning" };
  }
  if (normalized.startsWith("assumed_short_context_rates:")) {
    return { key: warning, title: "Short-context rates assumed", detail: readableWarning(warning), category: "pricing", categoryLabel: "Pricing assumption", tone: "info", actionLabel: "Pricing review" };
  }
  if (normalized.startsWith("missing_long_context_pricing:")) {
    return { key: warning, title: "Long-context card missing", detail: readableWarning(warning), category: "pricing", categoryLabel: "Pricing assumption", tone: "warning", actionLabel: "Pricing review" };
  }
  if (normalizedText === "expensive session concentration") {
    return { key: warning, title: "Cost concentrated in one session", detail: "One session accounts for most of this repo or folder's estimated API-equivalent cost.", category: "review", categoryLabel: "Needs review", tone: "warning", actionLabel: "Top sessions" };
  }
  if (normalizedText === "failed commands" || normalizedText === "command issues") {
    return { key: warning, title: "Possible failed commands", detail: "Command or tool failures were detected in sessions for this repo or folder.", category: "review", categoryLabel: "Needs review", tone: "critical", actionLabel: "Commands tab" };
  }
  if (normalizedText === "high-token no-edit") {
    return { key: warning, title: "High-token session without edits", detail: "At least one high-token session has no detected file edits; it may be research, missing path data, or expensive stuck work.", category: "review", categoryLabel: "Needs review", tone: "warning", actionLabel: "Session review" };
  }
  if (normalizedText === "low cache rate") {
    return { key: warning, title: "Low cache reuse", detail: "Input tokens may be driving more estimated cost because cache reuse is low in this filtered view.", category: "review", categoryLabel: "Needs review", tone: "warning", actionLabel: "Token shape" };
  }
  if (normalizedText === "output heavy sessions") {
    return { key: warning, title: "Output-heavy sessions", detail: "Output tokens are unusually high compared with total token volume.", category: "review", categoryLabel: "Needs review", tone: "info", actionLabel: "Token shape" };
  }
  if (normalizedText === "unknown pricing" || normalizedText === "unknown cost") {
    return { key: warning, title: "Some sessions cannot be priced", detail: "Token splits, model metadata, or pricing coverage are missing, so some API-equivalent costs are unavailable.", category: "pricing", categoryLabel: "Pricing incomplete", tone: "warning", actionLabel: "Pricing review" };
  }
  if (normalizedText === "missing token breakdown") {
    return { key: warning, title: "Missing token breakdowns", detail: "Some local session records do not include enough detail to split tokens by input, cache, output, or reasoning.", category: "data", categoryLabel: "Data caveat", tone: "warning", actionLabel: "Session review" };
  }
  if (normalizedText === "claude local commands only") {
    return { ...fallback, title: "Local commands only", actionLabel: "Nothing to fix" };
  }
  if (normalizedText === "claude synthetic zero usage") {
    return { key: warning, title: "Claude synthetic usage marker", detail: "Claude only persisted a local zero-usage placeholder, so RepoSpend cannot recover real model or token counts for those sessions.", category: "data", categoryLabel: "Data caveat", tone: "warning", actionLabel: "No local fix" };
  }
  if (normalizedText === "repo unverified no git root") {
    return { key: warning, title: "Repo grouping unverified", detail: "RepoSpend could not verify the Git root from local metadata, so grouping may be based on an inferred folder.", category: "data", categoryLabel: "Data caveat", tone: "info", actionLabel: "Path check" };
  }
  if (normalizedText === "copilot missing cwd") {
    return { key: warning, title: "Copilot missing workspace", detail: "GitHub Copilot did not include a local workspace path, so the session is grouped under Unknown repo/folder.", category: "data", categoryLabel: "Data caveat", tone: "info", actionLabel: "No local fix" };
  }
  if (normalizedText === "copilot partial token breakdown") {
    return { key: warning, title: "Partial Copilot token split", detail: "GitHub Copilot exposed only partial token breakdowns for some local records.", category: "data", categoryLabel: "Data caveat", tone: "warning", actionLabel: "Session review" };
  }
  if (normalizedText === "claude session split by activity day") {
    return { key: warning, title: "Claude session split by activity day", detail: "Claude activity crossed day or model boundaries, so RepoSpend split it to keep daily totals accurate.", category: "normalization", categoryLabel: "Normalization note", tone: "info", actionLabel: "No action needed" };
  }
  if (normalizedText === "duplicate or stale token snapshots skipped") {
    return { key: warning, title: "Duplicate token snapshots skipped", detail: "RepoSpend skipped repeated or stale token records to avoid double-counting usage.", category: "normalization", categoryLabel: "Normalization note", tone: "info", actionLabel: "No action needed" };
  }
  if (normalizedText === "token direct usage ignored after cumulative snapshot") {
    return { key: warning, title: "Token snapshots de-duplicated", detail: "Direct token usage was ignored after a cumulative snapshot to avoid double-counting.", category: "normalization", categoryLabel: "Normalization note", tone: "info", actionLabel: "No action needed" };
  }
  if (normalizedText.startsWith("invalid token snapshots")) {
    return { key: warning, title: "Invalid token snapshots skipped", detail: "Malformed token snapshots were skipped while counting tokens.", category: "normalization", categoryLabel: "Normalization note", tone: "warning", actionLabel: "Source data" };
  }
  if (normalizedText === "copilot duplicate session merged") {
    return { key: warning, title: "Duplicate Copilot fragments merged", detail: "RepoSpend merged duplicate GitHub Copilot session fragments before aggregating usage.", category: "normalization", categoryLabel: "Normalization note", tone: "info", actionLabel: "No action needed" };
  }
  if (normalizedText === "model inferred from import source") {
    return { key: warning, title: "Model inferred from metadata", detail: "Model name was inferred from local import metadata because the primary session record did not include it.", category: "normalization", categoryLabel: "Normalization note", tone: "info", actionLabel: "No action needed" };
  }
  return fallback;
}

function RepoComparisonCard({ repo, allRepos }: { repo: RepoRow; allRepos: RepoRow[] }) {
  if (allRepos.length <= 1) return null;
  const ranked = [...allRepos].sort((a, b) => nullableNumber(b.estimatedCostUsd) - nullableNumber(a.estimatedCostUsd));
  const rank = ranked.findIndex((item) => item.id === repo.id) + 1;
  const totalCost = allRepos.reduce((sum, item) => sum + (item.estimatedCostUsd ?? 0), 0);
  const share = totalCost > 0 && repo.estimatedCostUsd !== undefined ? repo.estimatedCostUsd / totalCost : 0;
  return (
    <div className="detail-card">
      <h3>Compared to other repos / folders</h3>
      <div className="mt-3 grid gap-2 md:grid-cols-3">
        <MiniStat label="Cost rank" value={rank ? `#${rank} of ${allRepos.length}` : "Unknown"} />
        <MiniStat label="Share of filtered cost" value={<PercentValue value={share} />} />
        <MiniStat label="Most expensive repo / folder" value={ranked[0]?.label ?? "Unknown"} />
      </div>
    </div>
  );
}

function RepoCommandsTab({ sessions, commandTotals, onOpenSession }: { sessions: Session[]; commandTotals: RepoCommandTotals; onOpenSession?: (sessionId: string) => void }) {
  const reviewSessions = sessions.filter(sessionNeedsCommandReview).slice(0, 8);
  const issueSamples = sessions.flatMap((session) => (session.commandIssueSamples ?? []).map((issue) => ({ session, issue })));
  const issueClusters = repoCommandIssueClusters(issueSamples).slice(0, 8);
  return (
    <div className="repo-tab-body">
      <div className="detail-card">
        <h3>Command summary</h3>
        <div className="mt-3 grid gap-2 md:grid-cols-4">
          <MiniStat label="Important issues" value={<CountValue value={commandTotals.important} noun="issue" />} />
          <MiniStat label="Harmless exits" value={<CountValue value={commandTotals.harmless} noun="event" />} />
          <MiniStat label="Repeated clusters" value={<CountValue value={commandTotals.repeated} noun="cluster" />} />
          <MiniStat label="Sessions to review" value={<CountValue value={reviewSessions.length} noun="session" />} />
        </div>
        {commandTotals.important === 0 ? <p className="success-state mt-4">No flagged shell commands.</p> : null}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="detail-card">
          <h3>Possible failed command clusters</h3>
          <div className="mt-3 space-y-2">
            {issueClusters.map((cluster) => (
              <div className="issue-row command-cluster-row" key={cluster.command}>
                <div>
                  <div className="font-mono text-xs text-slate-100" title={cluster.command}>{shortCommand(cluster.command)}</div>
                  <p className="mt-1 text-xs text-slate-500">{cluster.reason}</p>
                </div>
                <div className="issue-row-badges">
                  <Badge label={count(cluster.count, "event")} />
                  <Badge label={count(cluster.sessionIds.size, "session")} />
                  <Badge label={readableIssueLabel(cluster.category)} />
                  <Badge label={`${cluster.impact} impact`} />
                </div>
              </div>
            ))}
            {!issueClusters.length ? <p className="text-sm text-slate-600">No possible failed command samples were available.</p> : null}
          </div>
        </div>
        <div className="detail-card">
          <h3>Sessions to review</h3>
          <div className="repo-model-list">
            {reviewSessions.map((session) => (
              <button className="repo-model-row buttonless-row" key={session.id} type="button" onClick={() => onOpenSession?.(session.id)}>
                <strong>{sessionDisplayTitle(session)}</strong>
                <span>{count(importantCommandFailures(session), "issue")} · {count(session.repeatedFailureClusters ?? 0, "cluster")} · {formatDuration(session.durationMs)}</span>
              </button>
            ))}
            {!reviewSessions.length ? <p className="text-sm text-slate-600">No sessions need command review.</p> : null}
          </div>
        </div>
      </div>
    </div>
  );
}

type RepoCommandIssueSample = { session: Session; issue: NonNullable<Session["commandIssueSamples"]>[number] };
type RepoCommandIssueCluster = {
  command: string;
  reason: string;
  category: NonNullable<Session["commandIssueSamples"]>[number]["category"];
  impact: NonNullable<Session["commandIssueSamples"]>[number]["impact"];
  severity: NonNullable<Session["commandIssueSamples"]>[number]["severity"];
  count: number;
  sessionIds: Set<string>;
};

function repoCommandIssueClusters(samples: RepoCommandIssueSample[]): RepoCommandIssueCluster[] {
  const priority = { critical: 0, warning: 1, info: 2, ignored: 3, none: 4 } satisfies Record<RepoCommandIssueCluster["severity"], number>;
  const clusters = new Map<string, RepoCommandIssueCluster>();
  samples
    .filter(({ issue }) => issue.severity === "critical" || issue.severity === "warning")
    .forEach(({ session, issue }) => {
      const key = issue.command;
      const existing = clusters.get(key);
      if (!existing) {
        clusters.set(key, {
          command: issue.command,
          reason: issue.reason,
          category: issue.category,
          impact: issue.impact,
          severity: issue.severity,
          count: 1,
          sessionIds: new Set([session.id]),
        });
        return;
      }
      existing.count += 1;
      existing.sessionIds.add(session.id);
      if (priority[issue.severity] < priority[existing.severity]) {
        existing.reason = issue.reason;
        existing.category = issue.category;
        existing.impact = issue.impact;
        existing.severity = issue.severity;
      }
    });
  return [...clusters.values()].sort((a, b) => priority[a.severity] - priority[b.severity] || b.count - a.count || b.sessionIds.size - a.sessionIds.size || a.command.localeCompare(b.command));
}

function RepoMetadataTab({ repo, sessions, data }: { repo: RepoRow; sessions: Session[]; data: ApiData }) {
  const sourcePaths = [...new Set(sessions.map((session) => session.sourcePath).filter(Boolean))];
  const rawPaths = [...new Set(sessions.map((session) => session.repoRoot).filter(Boolean))];
  const edited = sessions.reduce((sum, session) => sum + (session.fileEditCount ?? 0), 0);
  const read = sessions.reduce((sum, session) => sum + (session.fileReadCount ?? 0), 0);
  const sessionsWithEdits = sessions.filter((session) => (session.fileEditCount ?? 0) > 0).length;
  return (
    <div className="repo-tab-body">
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="detail-card">
          <h3>Repo / folder grouping</h3>
          <div className="metadata-list mt-3">
            <MetadataRow label="Repo / folder" value={repo.label} />
            <MetadataRow label="Root path" value={shortPath(repo.id)} title={repo.id} />
            <MetadataRow label="Grouping method" value="Git repo root when available; otherwise folder/path fallback." />
            <MetadataRow label="Sessions" value={count(repo.sessionCount, "session")} />
          </div>
        </div>
        <div className="detail-card">
          <h3>Local scan metadata</h3>
          <div className="metadata-list mt-3">
            <MetadataRow label={demoNow ? "Sample snapshot" : "Last scan"} value={formatDateTime(data.scan.lastScannedAt)} />
            <MetadataRow label="Session files scanned" value={count(data.scan.sessionFileCount, "file")} />
            <MetadataRow label="Raw events" value={count(data.scan.rawEventCount, "event")} />
            <MetadataRow label="Parse failures" value={count(data.scan.parseFailureCount, "failure")} />
          </div>
        </div>
        <div className="detail-card xl:col-span-2">
          <h3>Source format limitations</h3>
          <p className="mt-2 text-sm text-slate-600">Estimated API-equivalent cost depends on local token splits and pricing coverage. Some log formats expose file edit counts without stable file paths, so file-level analysis may be limited even when edit counts are present.</p>
        </div>
        <div className="detail-card xl:col-span-2">
          <h3>File activity</h3>
          <div className="mt-3 grid gap-2 md:grid-cols-4">
            <MiniStat label="Files edited" value={<CountValue value={edited} noun="file" />} />
            <MiniStat label="Files read" value={<CountValue value={read} noun="file" />} />
            <MiniStat label="Sessions with edits" value={<CountValue value={sessionsWithEdits} noun="session" />} />
            <MiniStat label="Tokens per edit" value={<TokenIntensityValue label={repo.tokenRoiLabel} title={repo.tokenRoiTitle} />} />
          </div>
          {edited > 0 ? (
            <div className="compact-warning mt-4">
              File edit counts were detected, but stable file paths are unavailable for this log format.
              <details>
                <summary>Learn more</summary>
                <p>RepoSpend can count file reads and edits from local session metadata, but some source formats do not persist stable per-file paths.</p>
              </details>
            </div>
          ) : <p className="mt-3 text-sm text-slate-600">No file edits were detected for this repo or folder in the current filtered view.</p>}
        </div>
        <details className="detail-card metadata-disclosure">
          <summary>
            <span>Raw paths</span>
            <small>{count(rawPaths.length, "path")}</small>
          </summary>
          <div className="metadata-list mt-3">
            {rawPaths.slice(0, 8).map((path) => <MetadataRow key={path} label="Repo/folder path" value={shortPath(path)} title={path} />)}
            {!rawPaths.length ? <MetadataRow label="Repo/folder path" value="Unavailable" /> : null}
          </div>
        </details>
        <details className="detail-card metadata-disclosure">
          <summary>
            <span>Data source files</span>
            <small>{count(sourcePaths.length, "file")}</small>
          </summary>
          <div className="metadata-list mt-3">
            {sourcePaths.slice(0, 8).map((path) => <MetadataRow key={path} label="Source file" value={shortPath(path)} title={path} />)}
            {!sourcePaths.length ? <MetadataRow label="Source file" value="Unavailable" /> : null}
          </div>
        </details>
      </div>
    </div>
  );
}

function SessionsTable({
  sessions,
  compact = false,
  pageSize,
  selectedSessionId,
  onSelectSession,
  visibleColumns = defaultSessionColumns,
  onPageSizeChange,
}: {
  sessions: Session[];
  compact?: boolean;
  pageSize: number;
  selectedSessionId?: string | null;
  onSelectSession?: (sessionId: string) => void;
  visibleColumns?: SessionColumnKey[];
  onPageSizeChange?: (pageSize: number) => void;
}) {
  const [sort, setSort] = React.useState<{ key: SessionSortKey; direction: SortDirection }>({ key: "cost", direction: "desc" });
  const sortedSessions = React.useMemo(() => sortSessionRows(sessions, sort), [sessions, sort]);
  const pager = usePagination(sortedSessions, pageSize);
  const hasColumn = React.useCallback((column: SessionColumnKey) => visibleColumns.includes(column), [visibleColumns]);
  const costOutlierThreshold = React.useMemo(() => sessionCostOutlierThreshold(sessions), [sessions]);
  // Identical titles (retries, "continue") get their short id so each row stays identifiable.
  const titleCounts = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const session of pager.items) counts.set(sessionDisplayTitle(session), (counts.get(sessionDisplayTitle(session)) ?? 0) + 1);
    return counts;
  }, [pager.items]);
  return (
    <div className="table-wrap">
      <table className={`sessions-table session-cards ${compact ? "compact-table" : ""}`}>
        <thead>
          <tr>
            <SortableTh label="Session" column="session" sort={sort} setSort={setSort} />
            <SortableTh label="API-equivalent cost" column="cost" sort={sort} setSort={setSort} />
            <SortableTh label="Tokens" column="tokens" sort={sort} setSort={setSort} />
            {!compact ? <SortableTh label="Repo / folder" column="repo" sort={sort} setSort={setSort} /> : null}
            {!compact ? <SortableTh label="Agent" column="app" sort={sort} setSort={setSort} /> : null}
            <SortableTh label="Model" column="model" sort={sort} setSort={setSort} />
            <SortableTh label="Started" column="started" sort={sort} setSort={setSort} />
            {hasColumn("outcome") ? <th>Outcome</th> : null}
            {hasColumn("duration") ? <SortableTh label="Duration" column="duration" sort={sort} setSort={setSort} /> : null}
            {!compact && hasColumn("input") ? <SortableTh label="Total input" column="input" sort={sort} setSort={setSort} /> : null}
            {!compact && hasColumn("cached") ? <SortableTh label="Cached" column="cached" sort={sort} setSort={setSort} /> : null}
            {!compact && hasColumn("output") ? <SortableTh label="Output" column="output" sort={sort} setSort={setSort} /> : null}
            {!compact && hasColumn("reasoning") ? <SortableTh label="Reasoning" column="reasoning" sort={sort} setSort={setSort} /> : null}
            {hasColumn("messages") ? <SortableTh label="Messages" column="messages" sort={sort} setSort={setSort} /> : null}
            {hasColumn("prompts") ? <SortableTh label="Prompts" column="prompts" sort={sort} setSort={setSort} /> : null}
            {hasColumn("commands") ? <SortableTh label="Commands" column="commands" sort={sort} setSort={setSort} /> : null}
            {hasColumn("commandIssues") ? <SortableTh label="Possible failed commands" column="failed" sort={sort} setSort={setSort} /> : null}
            {hasColumn("edits") ? <SortableTh label="Edits" column="files" sort={sort} setSort={setSort} /> : null}
            {hasColumn("parse") ? <th>Parse</th> : null}
            {!compact && hasColumn("tokenMethod") ? <th>Token method</th> : null}
            {!compact && hasColumn("confidence") ? <th>Confidence</th> : null}
            {!compact && hasColumn("checkpoints") ? <th>Checkpoints</th> : null}
          </tr>
        </thead>
        <tbody>
          {pager.items.map((session) => {
            const title = sessionDisplayTitle(session);
            const full = sessionFullTitle(session);
            const app = session.sourceApp || surfaceLabel(session.detectedSurface);
            const surface = sessionSurfaceLabel(session);
            const duplicate = (titleCounts.get(title) ?? 0) > 1;
            // Rows sharing a title are told apart by their short id, for screen readers too.
            const metaId = `session-meta-${session.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
            return (
            <tr
              key={session.id}
              onClick={() => onSelectSession?.(session.id)}
              className={`${selectedSessionId === session.id ? "selected" : ""} ${isCostOutlier(session, costOutlierThreshold) ? "cost-outlier-row" : ""} ${onSelectSession ? "clickable-row" : ""}`}
            >
              <td className="session-title-first" title={full.length > 600 ? full.slice(0, 600) + "…" : full}>
                {/* The row is clickable for pointers; this button is the keyboard and screen reader target. */}
                {onSelectSession ? <button type="button" className="session-title-link" aria-describedby={duplicate ? metaId : undefined}>{title}</button> : <span className="session-title-link">{title}</span>}
                {duplicate ? <small className="session-title-meta" id={metaId}>{sessionShortId(session.id)}</small> : null}
              </td>
              <td data-label="API-equivalent cost"><CostValue value={session.estimatedCostUsd} session={session} /></td>
              <td data-label="Tokens"><TokenValue value={session.totalTokens} showUnit={false} /></td>
              {!compact ? <td className="session-repo-cell" data-label="Repo / folder"><RepoLabel name={session.repoName} verified={sessionIsRepoVerified(session)} truncate /></td> : null}
              {!compact ? <td className="session-wrap-cell" data-label="Agent"><span className="agent-cell" title={app === "Unknown" ? sourceLabel(session.sourceClient) : app}><SourceBadge source={session.sourceClient} />{surface ? <small>{surface}</small> : null}</span></td> : null}
              <td className="session-wrap-cell" data-label="Model"><SessionModelLabel session={session} /></td>
              <td className="session-wrap-cell" data-label="Started" title={formatDateTime(session.startedAt)}>{formatShortDateTime(session.startedAt, demoNow ? new Date(demoNow) : undefined)}</td>
              {hasColumn("outcome") ? <td data-label="Outcome"><OutcomeBadge outcome={session.sessionOutcome} /></td> : null}
              {hasColumn("duration") ? <td data-label="Duration">{formatDuration(session.durationMs)}</td> : null}
              {!compact && hasColumn("input") ? <td data-label="Total input"><TokenValue value={session.inputTokens} showUnit={false} /></td> : null}
              {!compact && hasColumn("cached") ? <td data-label="Cached"><TokenValue value={session.cachedInputTokens} showUnit={false} /></td> : null}
              {!compact && hasColumn("output") ? <td data-label="Output"><TokenValue value={session.outputTokens} showUnit={false} /></td> : null}
              {!compact && hasColumn("reasoning") ? <td data-label="Reasoning"><TokenValue value={session.reasoningTokens} showUnit={false} /></td> : null}
              {hasColumn("messages") ? <td data-label="Messages"><CountValue value={session.messageCount} noun="message" showUnit={false} /></td> : null}
              {hasColumn("prompts") ? <td data-label="Prompts"><CountValue value={session.userPromptCount ?? 0} noun="prompt" showUnit={false} /></td> : null}
              {hasColumn("commands") ? <td data-label="Commands"><CountValue value={session.shellCommandCount ?? 0} noun="command" showUnit={false} /></td> : null}
              {hasColumn("commandIssues") ? <td data-label="Possible failed commands"><CountValue value={importantCommandFailures(session)} noun="issue" showUnit={false} /></td> : null}
              {hasColumn("edits") ? <td data-label="Edits"><CountValue value={session.fileEditCount ?? 0} noun="edit" showUnit={false} /></td> : null}
              {hasColumn("parse") ? <td data-label="Parse"><Badge label={session.parseStatus ?? "unknown"} title={(session.parseErrors ?? []).join("\n") || "No parse errors"} /></td> : null}
              {!compact && hasColumn("tokenMethod") ? <td data-label="Token method"><Badge label={aggregationMethodLabel(session.tokenAggregationMethod ?? "unknown")} /></td> : null}
              {!compact && hasColumn("confidence") ? <td data-label="Confidence"><Badge label={session.tokenConfidence ?? "low"} /></td> : null}
              {!compact && hasColumn("checkpoints") ? <td data-label="Checkpoints"><CountValue value={session.tokenSnapshotCount ?? 0} noun="checkpoint" showUnit={false} /></td> : null}
            </tr>
            );
          })}
        </tbody>
      </table>
      <PaginationControls
        page={pager.page}
        pageCount={pager.pageCount}
        total={sortedSessions.length}
        pageSize={pageSize}
        onPageChange={pager.setPage}
        {...(onPageSizeChange ? { pageSizeOptions, onPageSizeChange } : {})}
      />
    </div>
  );
}

function SessionDetailPanel({ session, initialTab = "overview" }: { session: Session | undefined; initialTab?: SessionDetailTab }) {
  const [activeTab, setActiveTab] = React.useState<SessionDetailTab>(initialTab);
  const [timelineSearch, setTimelineSearch] = React.useState("");
  const [timelineRole, setTimelineRole] = React.useState<TimelineRoleFilter>("all");
  const [expandedTimelineItems, setExpandedTimelineItems] = React.useState<Set<string>>(() => new Set());
  const [titleOpen, setTitleOpen] = React.useState(false);

  React.useEffect(() => {
    setTitleOpen(false);
    setActiveTab(initialTab);
    setTimelineSearch("");
    setTimelineRole("all");
    setExpandedTimelineItems(new Set());
  }, [initialTab, session?.id]);

  if (!session) {
    return (
      <div className="panel p-5">
        <h2 className="text-base font-semibold">Session details</h2>
        <p className="mt-2 text-sm text-slate-600">No session selected. Select a row to inspect one session.</p>
      </div>
    );
  }
  const originalTitle = sessionTitleSource(session);
  const positives = sessionPositiveSignals(session);
  const concerns = sessionConcernSignals(session);
  const importantIssues = (session.commandIssueSamples ?? []).filter((issue) => issue.severity === "critical" || issue.severity === "warning");
  const commandIssueSamples = importantIssues.length ? importantIssues : (session.commandIssueSamples ?? []).slice(0, 6);
  const hasCommandReview = importantCommandFailures(session) > 0;
  const promptTimeline = session.promptTimeline ?? [];
  const tabs: Array<{ key: SessionDetailTab; label: string }> = [
    { key: "overview", label: "Overview" },
    { key: "timeline", label: "Timeline" },
    { key: "files", label: "Files & Commands" },
    { key: "tokens", label: "Tokens & Cost" },
    { key: "metadata", label: "Metadata" },
  ];
  const filteredTimeline = promptTimeline.filter((item) => {
    const matchesRole = timelineRole === "all" || item.role === timelineRole;
    const matchesSearch = !timelineSearch.trim() || item.text.toLowerCase().includes(timelineSearch.trim().toLowerCase());
    return matchesRole && matchesSearch;
  });
  const toggleTimelineItem = (id: string) => {
    setExpandedTimelineItems((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="panel session-detail-panel overflow-hidden">
      <div className="session-detail-heading">
        <div>
          <div className="session-detail-eyebrow">Session · {session.repoName} · {formatDateTime(session.startedAt)}</div>
          <h2 title={sessionDisplayTitle(session)}>{sessionDisplayTitle(session)}</h2>
          {originalTitle && originalTitle !== sessionDisplayTitle(session) ? (
            <button type="button" className="text-button" aria-expanded={titleOpen} aria-controls="session-original-title" onClick={() => setTitleOpen(!titleOpen)}>
              {titleOpen ? "Hide original" : `Show original · ${countExact(originalTitle.length, "character")}`}
            </button>
          ) : null}
          {titleOpen ? <pre id="session-original-title" className="session-original-title">{originalTitle}</pre> : null}
          <div className="session-summary-meta">
            <span>{sourceLabel(session.sourceClient)}</span>
            {sessionSurfaceLabel(session) ? <span>{sessionSurfaceLabel(session)}</span> : null}
            <span>{formatDuration(session.durationMs)}</span>
            <span>{costLabel(session)}{session.estimatedCostUsd === undefined ? "" : " estimated"}</span>
          </div>
          <p>{sessionSummarySentence(session)}</p>
        </div>
        <BadgeRow labels={sessionBadges(session)} />
      </div>

      <div className="session-key-metrics">
        <MiniStat label="Estimated cost" value={<CostValue value={session.estimatedCostUsd} session={session} />} />
        <MiniStat label="Total tokens" value={<TokenValue value={session.totalTokens} />} />
        <MiniStat label="Duration" value={formatDuration(session.durationMs)} />
        <div className="session-model-stat"><MiniStat label={session.modelUsage && session.modelUsage.length > 1 ? "Main model" : "Model"} value={<SessionModelLabel session={session} />} /></div>
        <MiniStat label="File edits" value={<CountValue value={session.fileEditCount ?? 0} noun="edit" />} />
        <MiniStat label="Commands" value={<CountValue value={session.shellCommandCount ?? 0} noun="command" />} />
      </div>

      {session.modelUsage && session.modelUsage.length > 1 ? (
        <div className="session-model-mix">
          <h3>Models in this session <small>share of recorded tokens, API-equivalent cost</small></h3>
          <ul>
            {[...session.modelUsage].sort((a, b) => b.totalTokens - a.totalTokens).map((part, index) => (
              <li key={index}>
                <ModelLabel model={part.model} />
                <span>{tokens(part.totalTokens)} · {session.totalTokens ? percent(part.totalTokens / session.totalTokens) : "—"} · {costLabel(part)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="session-detail-tabs" role="tablist" aria-label="Session detail sections">
        {tabs.map((tab) => (
          <button
            className={activeTab === tab.key ? "active" : ""}
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.key}
            onClick={() => setActiveTab(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="session-detail-body">
        {activeTab === "overview" ? (
          <div className="session-tab-grid">
            {hasCommandReview ? (
              <SessionDetailCard className="session-card-wide" title="Why this session was flagged">
                <CommandReviewEvidence session={session} issues={commandIssueSamples} />
              </SessionDetailCard>
            ) : null}
            <SessionDetailCard title="Highlights">
              {positives.length ? <SignalList items={positives} /> : <p className="detail-muted">No strong positive signals were detected from local metadata.</p>}
            </SessionDetailCard>
            <SessionDetailCard title="Review before action">
              {concerns.length ? <SignalList items={concerns} /> : <p className="detail-muted">No obvious issues detected for this session.</p>}
              {session.parseStatus && session.parseStatus !== "ok" ? (
                <button className="text-button mt-2" type="button" onClick={() => setActiveTab("metadata")}>View parser details in Metadata</button>
              ) : null}
            </SessionDetailCard>
            <SessionDetailCard title="Session activity">
              <div className="session-mini-grid">
                <MiniStat label="Messages" value={<CountValue value={session.messageCount} noun="message" />} />
                <MiniStat label="Prompts" value={<CountValue value={session.userPromptCount ?? 0} noun="prompt" />} />
                <MiniStat label="Assistant replies" value={<CountValue value={session.assistantMessageCount ?? 0} noun="reply" />} />
                <MiniStat label="Tool calls" value={<CountValue value={session.toolCallCount ?? 0} noun="tool call" />} />
                <MiniStat label="Possible failed commands" value={<CountValue value={importantCommandFailures(session)} noun="command" />} />
                <MiniStat
                  label="Compactions"
                  value={<CompactionSummary compaction={session.compaction} />}
                  help={compactionHelpText(session.compaction)}
                />
              </div>
            </SessionDetailCard>
            <SessionDetailCard title="Token breakdown">
              <TokenBreakdownGrid session={session} />
            </SessionDetailCard>
            {session.compaction && session.compaction.count > 0 ? (
              <SessionDetailCard className="session-card-wide" title="Compaction events">
                <CompactionEventList compaction={session.compaction} />
              </SessionDetailCard>
            ) : null}
          </div>
        ) : null}

        {activeTab === "timeline" ? (
          <div className="session-tab-stack">
            <div className="session-timeline-toolbar">
              <label className="search-field session-timeline-search">
                <Search className="h-4 w-4" aria-hidden />
                <input value={timelineSearch} onChange={(event) => setTimelineSearch(event.target.value)} placeholder="Search timeline" />
              </label>
              <div className="session-filter-buttons" aria-label="Timeline filter">
                {([
                  ["all", "All"],
                  ["user", "Prompts"],
                  ["assistant", "Assistant"],
                ] as Array<[TimelineRoleFilter, string]>).map(([filter, label]) => (
                  <button className={timelineRole === filter ? "active" : ""} key={filter} type="button" onClick={() => setTimelineRole(filter)}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {filteredTimeline.length ? (
              <ol className="timeline-list session-message-list">
                {filteredTimeline.map((item, index) => {
                  const id = `${item.role}-${item.timestamp ?? "step"}-${index}`;
                  const expanded = expandedTimelineItems.has(id);
                  return (
                    <li key={id}>
                      <div className="timeline-meta">
                        <Badge label={item.role === "user" ? "Prompt" : "Assistant"} />
                        <span>{item.timestamp ? formatDateTime(item.timestamp) : `Step ${index + 1}`}</span>
                      </div>
                      <p className={expanded ? "expanded" : ""}>{item.text}</p>
                      {item.text.length > 280 ? (
                        <button className="text-button mt-2" type="button" onClick={() => toggleTimelineItem(id)}>
                          {expanded ? "Collapse message" : "Expand full message"}
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="detail-muted">No timeline messages matched this view, or prompt text was not exposed by this local session log format.</p>
            )}
          </div>
        ) : null}

        {activeTab === "files" ? (
          <div className="session-tab-grid">
            <SessionDetailCard title="Files edited/read">
              <div className="session-mini-grid">
                <MiniStat label="Files edited" value={<CountValue value={session.fileEditCount ?? 0} noun="edit" />} />
                <MiniStat label="Files read" value={<CountValue value={session.fileReadCount ?? 0} noun="read" />} />
                <MiniStat label="Repo / folder" value={session.repoName} />
                <MiniStat label="Branch" value={session.gitBranch ?? "Unknown"} />
              </div>
            </SessionDetailCard>
            <SessionDetailCard title="Commands run">
              <div className="session-mini-grid">
                <MiniStat label="Shell commands" value={<CountValue value={session.shellCommandCount ?? 0} noun="command" />} />
                <MiniStat label="Tool calls" value={<CountValue value={session.toolCallCount ?? 0} noun="tool call" />} />
                <MiniStat label="Non-zero events" value={<CountValue value={session.nonZeroCommandEvents ?? 0} noun="event" />} />
                <MiniStat label="Harmless exits" value={<CountValue value={(session.harmlessNonZeroEvents ?? 0) + (session.exploratoryMisses ?? 0)} noun="event" />} />
              </div>
            </SessionDetailCard>
            <SessionDetailCard className="session-card-wide" title="Possible failed command evidence">
              <CommandReviewEvidence session={session} issues={commandIssueSamples} />
            </SessionDetailCard>
          </div>
        ) : null}

        {activeTab === "tokens" ? (
          <div className="session-tab-grid">
            <SessionDetailCard title="Token breakdown">
              <TokenBreakdownGrid session={session} />
            </SessionDetailCard>
            <SessionDetailCard title="Cache reuse">
              <div className="session-mini-grid">
                <MiniStat label="Cache reuse" value={<PercentValue value={session.inputTokens ? session.cachedInputTokens / session.inputTokens : 0} />} />
                <MiniStat label="Cached input" value={<TokenValue value={session.cachedInputTokens} />} />
                <MiniStat label="Total input" value={<TokenValue value={session.inputTokens} />} />
                <MiniStat label="Confidence" value={<Badge label={confidenceLabel(session.tokenConfidence ?? "low")} />} />
              </div>
              <p className="detail-muted mt-3">{cacheReuseDetail(session)}</p>
            </SessionDetailCard>
            <SessionDetailCard className="session-card-wide" title="Cost driver explanation">
              <p className="detail-muted">{costDriverExplanation(session)}</p>
              <div className="session-mini-grid mt-3">
                <MiniStat label="API-equivalent cost" value={<CostValue value={session.estimatedCostUsd} session={session} />} />
                <MiniStat label="Aggregation" value={<Badge label={aggregationMethodLabel(session.tokenAggregationMethod ?? "unknown")} />} />
                <MiniStat label="Token readings" value={<CountValue value={session.tokenSnapshotCount ?? 0} noun="reading" />} />
                <MiniStat label="Raw token total" value={session.rawTokenTotal === undefined ? "Unknown" : <TokenValue value={session.rawTokenTotal} />} />
              </div>
            </SessionDetailCard>
          </div>
        ) : null}

        {activeTab === "metadata" ? (
          <div className="session-tab-grid">
            <SessionDetailCard title="Repo / folder, branch, provider, source file">
              <div className="metadata-list">
                <MetadataRow label="Repo / folder" value={session.repoName} title={session.repoRoot} />
                <MetadataRow label="Root path" value={shortPath(session.repoRoot)} title={session.repoRoot} />
                <MetadataRow label="Branch" value={session.gitBranch ?? "Unknown"} />
                <MetadataRow label="Provider" value={session.provider ?? "Unknown"} />
                <MetadataRow label="AI provider" value={sourceLabel(session.sourceClient)} />
                <MetadataRow label="App / surface" value={session.sourceApp || surfaceLabel(session.detectedSurface)} />
                <MetadataRow label="Service tier" value={sessionServiceTierMetadata(session)} />
                <MetadataRow label="Source file" value={shortPath(session.sourcePath)} title={session.sourcePath} />
              </div>
            </SessionDetailCard>
            <SessionDetailCard title="Raw records">
              <div className="session-mini-grid">
                <MiniStat label="Raw records" value={<CountValue value={session.rawEventCount ?? 0} noun="record" />} />
                <MiniStat label="Messages" value={<CountValue value={session.messageCount} noun="message" />} />
                <MiniStat label="Started" value={formatDateTime(session.startedAt)} />
                <MiniStat label="Ended" value={formatDateTime(session.endedAt)} />
              </div>
            </SessionDetailCard>
            <SessionDetailCard className="session-card-wide" title="Debug details">
              <div className="metadata-list">
                <MetadataRow label="Session id" value={session.id} title={session.id} />
                <MetadataRow label="Parse status" value={session.parseStatus ?? "Unknown"} />
                <MetadataRow label="Token method" value={aggregationMethodLabel(session.tokenAggregationMethod ?? "unknown")} />
                <MetadataRow label="Surface confidence" value={session.surfaceConfidence ?? "Unknown"} />
                <MetadataRow label="Surface reason" value={session.surfaceReason ?? "Unknown"} />
                <MetadataRow label="Warnings" value={session.warnings.length ? session.warnings.map(readableWarning).join(", ") : "None"} />
                <MetadataRow label="Parse errors" value={(session.parseErrors ?? []).length ? (session.parseErrors ?? []).join(", ") : "None"} />
              </div>
            </SessionDetailCard>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function SessionDetailCard({ title, children, className = "" }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`detail-card session-detail-card ${className}`}>
      <h3>{title}</h3>
      <div className="mt-3">{children}</div>
    </div>
  );
}

function SignalList({ items }: { items: string[] }) {
  return (
    <ul className="signal-list">
      {items.map((item) => <li key={item}>{item}</li>)}
    </ul>
  );
}

function TokenBreakdownGrid({ session }: { session: Session }) {
  return (
    <div className="session-mini-grid">
      <MiniStat label="Total input" value={<TokenValue value={session.inputTokens} />} />
      <MiniStat label="Cached input" value={<TokenValue value={session.cachedInputTokens} />} />
      <MiniStat label="Output" value={<TokenValue value={session.outputTokens} />} />
      <MiniStat label="Reasoning" value={<TokenValue value={session.reasoningTokens} />} />
    </div>
  );
}

function MetadataRow({ label, value, title }: { label: string; value: React.ReactNode; title?: string | undefined }) {
  return (
    <div className="metadata-row">
      <span>{label}</span>
      <strong title={title}>{value}</strong>
    </div>
  );
}

function sessionSummarySentence(session: Session): string {
  const descriptors: string[] = [];
  if (session.totalTokens >= 1_000_000) descriptors.push("High-token session");
  else descriptors.push(`${tokens(session.totalTokens)} session`);
  descriptors.push(`with ${cacheReuseLabel(session)} cache reuse`);
  descriptors.push(importantCommandFailures(session) === 0 ? "and no possible failed commands" : `and ${count(importantCommandFailures(session), "possible failed command")}`);
  return `${descriptors.join(" ")}.`;
}

function cacheReuseLabel(session: Session): string {
  const rate = session.inputTokens ? session.cachedInputTokens / session.inputTokens : 0;
  if (rate >= 0.5) return "strong";
  if (rate >= 0.2) return "moderate";
  if (session.inputTokens > 0) return "low";
  return "unknown";
}

function cacheReuseDetail(session: Session): string {
  const rate = session.inputTokens ? session.cachedInputTokens / session.inputTokens : 0;
  if (isLocalCommandSession(session)) return "No model request ran in this session, so there is no cache use to measure.";
  if (!session.inputTokens) return "Cache reuse cannot be calculated because input token data is missing.";
  return `${percent(rate)} of input tokens were reported as cached input. Strong reuse usually means the model was able to reuse existing context efficiently.`;
}

function costDriverExplanation(session: Session): string {
  if (isLocalCommandSession(session)) return readableWarning("claude_local_commands_only");
  if (session.estimatedCostUsd === undefined) return "API-equivalent cost is unavailable because this session is missing pricing coverage or a token split.";
  const rows = [
    { label: "input", value: session.inputTokens },
    { label: "cached input", value: session.cachedInputTokens },
    { label: "output", value: session.outputTokens },
    { label: "reasoning", value: session.reasoningTokens },
  ].sort((a, b) => b.value - a.value);
  const top = rows[0] ?? { label: "input", value: session.inputTokens };
  return `The largest token bucket was ${top.label} at ${tokens(top.value)}. Cost is estimated from local token counts and the local pricing table, so it is an API-equivalent estimate rather than an invoice.${isPartlyPriced(session) ? ` It is a known subtotal: ${tokens(unpricedTokensOf(session))} can't be priced and are left out.` : ""}`;
}

function SessionDetailPage({ session, initialTab, onBack }: { session: Session | undefined; initialTab: SessionDetailTab; onBack: () => void }) {
  return (
    <section className="mt-4 space-y-4">
      <button className="text-button" type="button" onClick={onBack}>Back to sessions</button>
      <SessionDetailPanel session={session} initialTab={initialTab} />
    </section>
  );
}

const phoneQuery = "(max-width: 700px)";

/** Tracks the phone breakpoint, including window resizes and rotation. */
function usePhoneLayout(): boolean {
  const [phone, setPhone] = React.useState(() => typeof window.matchMedia === "function" && window.matchMedia(phoneQuery).matches);
  React.useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(phoneQuery);
    const sync = () => setPhone(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  return phone;
}

function SortableTh<T extends string>({
  label,
  column,
  sort,
  setSort,
  className,
}: {
  label: string;
  className?: string;
  column: T;
  sort: { key: T; direction: SortDirection };
  setSort: (sort: { key: T; direction: SortDirection }) => void;
}) {
  const active = sort.key === column;
  return (
    <th className={className} aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : undefined}>
      <button
        className={`sort-header ${active ? "active" : ""}`}
        aria-label={`Sort by ${label}${active ? `, currently ${sort.direction === "asc" ? "ascending" : "descending"}` : ""}`}
        onClick={() => setSort({ key: column, direction: active && sort.direction === "desc" ? "asc" : "desc" })}
        type="button"
      >
        <span>{label}</span>
        <ArrowDownUp className="h-3 w-3" aria-hidden />
        {active ? <span className="sr-only">sorted {sort.direction}</span> : null}
      </button>
    </th>
  );
}

function EmptyState({ data, onRefresh, filters, clear }: { data: ApiData; onRefresh: () => void; filters: Filters; clear: () => void }) {
  if (demoNow) return <div className="panel mt-4 p-6">
    <h2>No sample sessions match these filters.</h2>
    <a className="text-button" href="/">Return to the full demo week →</a>
  </div>;
  const narrowed = filters.source.length || filters.repo.length || filters.sourceApp.length || filters.model.length;
  if (narrowed || data.scan.sessionCount || ((filters.from || filters.to) && data.sourceStats.some(s=>s.sessionsImported))) {
    return <div className="panel p-4 space-y-3">
      <h2>No sessions match this view</h2>
      <p>Check the date range, agent, repository and model. A narrow filter can hide earlier activity.</p>
      <button className="button" onClick={clear}>Clear filters and show all dates</button>
    </div>;
  }
  const sourceLabels = data.sources.map((source) => source.label).join(", ") || "Codex, Claude Code, GitHub Copilot, Antigravity, Gemini CLI, OpenCode";
  const sourcePaths = data.sources.flatMap((source) => source.paths);
  return (
    <div className="panel mt-4 p-6">
      <div className="flex items-start gap-3">
        <Search className="mt-1 h-5 w-5 text-amber" aria-hidden />
        <div>
          <h2 className="text-base font-semibold">No local usage in this scan</h2>
          <p className="mt-1 text-sm text-slate-600">Providers scanned: {sourceLabels}. Run Codex, Claude Code, GitHub Copilot, Antigravity, Gemini CLI, or OpenCode locally, then refresh the scan. RepoSpend reads local files read-only and never mutates source data.</p>
          <p className="my-3 text-sm">Check the paths below with <code>npx repospend doctor</code> on Node.js 22.12+ or explore fictional sessions with <code>npx repospend demo</code>. Keep diagnostic output private.</p>
          {(filters.from || filters.to) && <button className="button" onClick={clear}>Check all dates</button>}
          <div className="source-checklist mt-4">
            {data.sourceStats.map((source) => (
              <div className="source-check-row" key={source.sourceId ?? source.homePath ?? source.sessionsPath ?? source.statePath ?? "source"}>
                <div>
                  <strong>{source.sourceLabel ?? "Source"}</strong>
                  <span title={sourceHomePath(source)}>{shortPath(sourceHomePath(source))}</span>
                </div>
                <Badge label={sourcePrimaryDataFound(source) ? "Path found" : "Path missing"} />
                <Badge label={(source.sessionsImported ?? 0) > 0 ? `${count(source.sessionsImported ?? 0, "session")} imported` : "No sessions imported"} />
                <span className="source-check-fix">{sourceEmptyFix(source)}</span>
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {sourcePaths.map((sourcePath) => <code className="inline-code" key={sourcePath}>{shortPath(sourcePath)}</code>)}
          </div>
          <p className="mt-3 text-sm text-slate-600">If history persistence is disabled or sessions are stored elsewhere, local usage may be unavailable to RepoSpend.</p>
          <button className="button mt-3" type="button" onClick={onRefresh}>Refresh scan</button>
          <div className="mt-3 space-y-1 text-sm text-slate-600">
            {data.sources.flatMap((source) => source.warnings).map((warning) => (
              <p className="warning-text" key={warning}>{warning}</p>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function LoadingState({ compact = false, data }: { compact?: boolean; data?: ApiData | null }) {
  const [elapsedMs, setElapsedMs] = React.useState(0);
  const startedAtRef = React.useRef(Date.now());

  React.useEffect(() => {
    startedAtRef.current = Date.now();
    setElapsedMs(0);
    const timer = window.setInterval(() => setElapsedMs(Date.now() - startedAtRef.current), 1000);
    return () => window.clearInterval(timer);
  }, [compact]);

  const elapsedSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const cursorEnabled = cursorSourceEnabled(data);
  const stages = [
    { label: "Discovering local source files", detail: `Codex, Claude Code, GitHub Copilot, Antigravity, Gemini CLI, OpenCode${cursorEnabled ? ", Cursor," : ","} and RTK paths` },
    { label: "Parsing sessions and token checkpoints", detail: "Reading transcripts and local SQLite/vscdb data" },
    { label: "Grouping by repo or inferred folder", detail: "Resolving cwd paths, models, warnings, and surfaces" },
    { label: "Estimating API-equivalent cost", detail: "Applying local pricing and dashboard filters" },
  ];
  const sourceRows = [
    { id: "codex", label: "Codex", detail: "CLI sessions and token checkpoints", count: data ? sourceImportedSessions(data, "codex") : 0 },
    { id: "claude", label: "Claude Code", detail: "Project JSONL transcripts and history", count: data ? sourceImportedSessions(data, "claude") : 0 },
    { id: "copilot", label: "GitHub Copilot", detail: "OpenTelemetry exports and VS Code chat transcripts", count: data ? sourceImportedSessions(data, "copilot") : 0 },
    { id: "antigravity", label: "Antigravity", detail: "Local agent conversations", count: data ? sourceImportedSessions(data, "antigravity") : 0 },
    { id: "gemini-cli", label: "Gemini CLI", detail: "Local chat checkpoints and session logs", count: data ? sourceImportedSessions(data, "gemini-cli") : 0 },
    { id: "opencode", label: "OpenCode", detail: "Local session and message storage", count: data ? sourceImportedSessions(data, "opencode") : 0 },
    ...(cursorEnabled ? [{ id: "cursor", label: "Cursor", detail: "Experimental JSONL and SQLite/vscdb discovery", count: data ? sourceImportedSessions(data, "cursor") : 0 }] : []),
  ];

  if (demoNow) return <div className="panel loading-state" role="status">Loading sample sessions…</div>;
  return (
    <div className={`panel loading-state ${compact ? "loading-state-compact" : ""}`}>
      <div className="loading-state-inner">
        <RefreshCw className="loading-state-icon animate-spin" aria-hidden />
        <div>
          <h2>{compact ? "Refreshing local scan" : "Loading local AI coding usage"}</h2>
          <p>
            {compact
              ? `Keeping the previous dashboard visible while RepoSpend rescans local files. ${elapsedSeconds}s elapsed.`
              : `RepoSpend is scanning local files, then grouping each session by Git repo or inferred folder. ${elapsedSeconds}s elapsed.`}
          </p>
          <div className="loading-source-grid" aria-label="Local scan sources">
            {sourceRows.map((source) => (
              <div className="loading-source-row" key={source.id}>
                <span className={`loading-source-dot loading-source-dot-${source.id}`} />
                <span>
                  <strong>{source.label}</strong>
                  <small>{data ? `${count(source.count, source.id === "rtk" ? "local report" : "previous session")} · ${source.detail}` : source.detail}</small>
                </span>
              </div>
            ))}
          </div>
          <div className="loading-stage-list" aria-label="Scan work checklist">
            {stages.map((stage) => (
              <div className="loading-stage-row" key={stage.label}>
                <span aria-hidden />
                <div>
                  <strong>{stage.label}</strong>
                  <small>{stage.detail}</small>
                </div>
              </div>
            ))}
          </div>
          {elapsedSeconds >= 12 ? (
            <p className="loading-state-note">Longer scans usually mean RepoSpend is reading a large local transcript set. Results will replace this view as soon as the scan finishes.</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const settingsTabs: Array<{ id: SettingsTab; label: string }> = [
  { id: "pricing", label: "Pricing" },
  { id: "subscriptions", label: "Subscriptions" },
  { id: "sources", label: "Data Sources" },
  { id: "doctor", label: "Data Doctor" },
  { id: "tokens", label: "Token Counting" },
  { id: "privacy", label: "Privacy" },
  { id: "advanced", label: "Advanced" },
  { id: "about", label: "About" },
];

const apiEquivalentCopy = "RepoSpend shows API-equivalent cost estimates. This is not your actual bill. Local Codex, Claude Code, GitHub Copilot, Antigravity, Gemini CLI, and OpenCode data may include token counts, but they do not always include your real subscription, credit, cache, or provider billing details.";

function SettingsStatusBanner({ data, onRescan, onOpenSources }: { data: ApiData; onRescan: () => void; onOpenSources: () => void }) {
  const codex = sourceImportedSessions(data, "codex");
  const claude = sourceImportedSessions(data, "claude");
  const copilot = sourceImportedSessions(data, "copilot");
  const cursor = sourceImportedSessions(data, "cursor");
  const sourceCounts = [
    count(codex, "Codex session"),
    count(claude, "Claude Code session"),
    count(copilot, "Copilot session"),
    count(sourceImportedSessions(data, "antigravity"), "Antigravity session"),
    count(sourceImportedSessions(data, "gemini-cli"), "Gemini CLI session"),
    count(sourceImportedSessions(data, "opencode"), "OpenCode session"),
  ];
  if (cursorSourceEnabled(data)) sourceCounts.push(count(cursor, "Cursor session"));
  return (
    <div className="settings-status-banner">
      <div>
        <div className="settings-status-title">{demoNow ? "Sample sessions loaded" : "Local scan complete"}</div>
        <p>
          {sourceCounts.join(", ")}, {count(data.scan.parseFailureCount, "parse issue")}.
        </p>
        {demoNow || cursorSourceEnabled(data) ? null : (
          <p>
            Cursor is an experimental opt-in source and is off.{" "}
            <button className="text-button" type="button" onClick={onOpenSources}>Enable Cursor in Data Sources</button>
          </p>
        )}
      </div>
      {!demoNow && <button className="button" type="button" onClick={onRescan}>
        <RefreshCw className="h-4 w-4" aria-hidden />
        Rescan local logs
      </button>}
    </div>
  );
}

type PricingGapSummary = {
  total: number;
  missingPrice: number;
  missingTokenDetail: number;
  missingModel: number;
  other: number;
  missingPriceModels: string[];
};

function PricingGapPanel({ gap, onReviewUnpricedSessions }: { gap: PricingGapSummary; onReviewUnpricedSessions: () => void }) {
  const hasGaps = gap.total > 0;
  const modelText = gap.missingPriceModels.length ? ` for ${listText(gap.missingPriceModels.slice(0, 3))}${gap.missingPriceModels.length > 3 ? " and more" : ""}` : "";
  return (
    <div className={`pricing-gap-panel ${hasGaps ? "pricing-gap-attention" : "pricing-gap-good"}`}>
      <div>
        <div className="pricing-gap-eyebrow">{hasGaps ? "Pricing gap triage" : "Pricing coverage"}</div>
        <h3>{hasGaps ? `${count(gap.total, "session")} ${gap.total === 1 ? "has" : "have"} usage without a usable rate` : "All token-bearing sessions can be priced"}</h3>
        <p>
          {gap.missingPrice > 0
            ? `${count(gap.missingPrice, "session")} need usable model rates${modelText}.`
            : "Every used model with detailed token data has a usable rate."}
          {" "}
          {gap.missingTokenDetail > 0
            ? `${count(gap.missingTokenDetail, "session")} are missing token splits or per-request input lengths; adding rates or rescanning the same records will not recover missing detail.`
            : "No token-split gaps were detected."}
          {" "}
          {gap.other > 0 ? `${count(gap.other, "session")} need session review after the next scan because the model rate looks usable but some usage was not priced.` : null}
        </p>
      </div>
      <div className="pricing-gap-stats" aria-label="Unpriced session causes">
        <PricingGapStat label="Missing rates" value={gap.missingPrice} />
        <PricingGapStat label="Token detail" value={gap.missingTokenDetail} />
        <PricingGapStat label="Model missing" value={gap.missingModel} />
        <PricingGapStat label="Review" value={gap.other} />
      </div>
      {hasGaps ? (
        <button className="button" type="button" onClick={onReviewUnpricedSessions}>
          Review unpriced sessions
        </button>
      ) : null}
    </div>
  );
}

function PricingGapStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="pricing-gap-stat">
      <span>{label}</span>
      <strong>{compactNumber(value)}</strong>
    </div>
  );
}

function pricingGapSummary(sessions: Session[], draft: Record<string, ModelPricing>): PricingGapSummary {
  const summary: PricingGapSummary = {
    total: 0,
    missingPrice: 0,
    missingTokenDetail: 0,
    missingModel: 0,
    other: 0,
    missingPriceModels: [],
  };
  const modelIds = new Set<string>();
  for (const session of sessions) {
    if (!unpricedTokensOf(session)) continue;
    summary.total += 1;
    const reason = pricingGapReason(session, draft);
    if (reason === "missingPrice") {
      summary.missingPrice += 1;
      const unpriced = unpricedModelsFromWarnings(session.warnings);
      if (unpriced.length) unpriced.forEach((model) => modelIds.add(model));
      else if (session.model) modelIds.add(session.model);
    } else if (reason === "missingTokenDetail") {
      summary.missingTokenDetail += 1;
    } else if (reason === "missingModel") {
      summary.missingModel += 1;
    } else {
      summary.other += 1;
    }
  }
  summary.missingPriceModels = [...modelIds].sort();
  return summary;
}

function SettingsPricingTab({
  data,
  draft,
  setDraft,
  edited,
  saving,
  feedback,
  onSave,
  onReset,
  onReviewUnpricedSessions,
}: {
  data: ApiData;
  draft: Record<string, ModelPricing>;
  setDraft: (draft: Record<string, ModelPricing>) => void;
  edited: string[];
  saving: boolean;
  feedback: PricingFeedback | null;
  onSave: () => Promise<void>;
  onReset: () => void;
  onReviewUnpricedSessions: () => void;
}) {
  const [expanded, setExpanded] = React.useState<ReadonlySet<string>>(() => new Set());
  const toggleExpanded = (model: string) => setExpanded((current) => {
    const next = new Set(current);
    if (!next.delete(model)) next.add(model);
    return next;
  });
  const [newModel, setNewModel] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [providerFilter, setProviderFilter] = React.useState<PricingProviderFilter>("all");
  const [viewFilter, setViewFilter] = React.useState<PricingViewFilter>("used");
  const warningModels = React.useMemo(() => unpricedModelsFromWarnings(data.sessions.flatMap((session) => session.warnings)), [data.sessions]);
  const freeModels = React.useMemo(() => freeModelsFromWarnings(data.sessions.flatMap((session) => session.warnings)), [data.sessions]);
  const localKeys = React.useMemo(() => localZeroKeysFromWarnings(data.sessions.flatMap((session) => session.warnings)), [data.sessions]);
  const localProviders = React.useMemo(() => zeroRateProviders(data.sessions), [data.sessions]);
  const usedModels = React.useMemo(() => {
    const providerKeys = [...localProviders].flatMap(([model, providers]) => providers.map((provider) => `${provider}/${model}`)).filter((key) => Object.hasOwn(draft, key));
    return usedPricingModels(draft, [...data.models.map((model) => model.id), ...localKeys, ...providerKeys], warningModels, data.pricing.contextRules);
  }, [draft, data.models, warningModels, data.pricing.contextRules, localKeys, localProviders]);
  const rows = pricingRows(draft, data.models, warningModels);
  const pricingGap = React.useMemo(() => pricingGapSummary(data.sessions, draft), [data.sessions, draft]);

  const isLocalZero = (model: string) => isLocalZeroPricing(model, draft[model]);
  const coveredByLocal = (model: string) => !warningModels.includes(model) && localKeys.some((key) => key.slice(key.indexOf("/") + 1) === model.toLowerCase());
  const removeRow = (model: string) => setDraft(Object.fromEntries(Object.entries(draft).filter(([key]) => key !== model)));
  const updatePrice = (model: string, key: keyof ModelPricing, value: string) => {
    model = pricingEditModel(model, draft);
    const parsed = value === "" ? undefined : Number(value);
    // Typing a rate replaces an explicit $0 choice.
    const basePricing: Partial<ModelPricing> = { ...(Object.hasOwn(draft, model) ? draft[model] : resolvePricingForModel(model, draft).pricing) };
    delete basePricing.localZero;
    setDraft({
      ...draft,
      [model]: {
        ...basePricing,
        [key]: parsed === undefined || Number.isFinite(parsed) ? parsed : draft[model]?.[key],
      } as ModelPricing,
    });
  };
  const addModel = () => {
    const model = newModel.trim();
    if (!model) return;
    setDraft({
      ...draft,
      [model]: draft[model] ?? {
        inputPerMillion: 0,
        cacheCreationInput5mPerMillion: 0,
        cacheCreationInput1hPerMillion: 0,
        cacheCreationInput30mPerMillion: 0,
        cacheCreationInput12hPerMillion: 0,
        cacheCreationInputPerMillion: 0,
        cachedInputPerMillion: 0,
        outputPerMillion: 0,
        reasoningOutputPerMillion: 0,
      },
    });
    setNewModel("");
    setViewFilter("all");
  };
  const visibleRows = rows.filter((row) => {
    const model = row.model.toLowerCase();
    const used = usedModels.has(row.model);
    const provider = pricingProvider(row.model);
    const missing = pricingMissing(row) && !pricingFree(row, warningModels, freeModels) && !isLocalZero(row.model) && !coveredByLocal(row.model);
    const matchesSearch = !search.trim() || matchesModel(model,search);
    if (!matchesSearch) return false;
    if (providerFilter !== "all" && provider !== providerFilter) return false;
    if (viewFilter === "used" && !used) return false;
    if (viewFilter === "missing" && (!missing || !used)) return false;
    return true;
  });
  const hiddenUnused = rows.filter((row) => !usedModels.has(row.model)).length;
  const visibleUnused = visibleRows.filter((row) => !usedModels.has(row.model)).length;
  const overdue = overduePricingNotices(data.pricing.info, demoNow ? new Date(demoNow) : new Date());
  const pricingPath = data.pricing.path ?? "~/.repospend/pricing.json";

  return (
    <div className="settings-tab-panel">
      <div className="settings-section-header">
        <div>
          <h2>Model pricing</h2>
          <p>{apiEquivalentCopy}</p>
        </div>
      </div>

      <PricingGapPanel gap={pricingGap} onReviewUnpricedSessions={onReviewUnpricedSessions} />
      {overdue.length ? (
        <div className="pricing-overdue" role="note">
          <strong>Pricing review overdue</strong>
          {overdue.map((notice) => <p key={notice}>{notice}</p>)}
          <p>Estimates keep using the installed rates. Update RepoSpend or save your own rates below.</p>
        </div>
      ) : null}

      <div className="pricing-toolbar">
        <label className="search-field pricing-search">
          <Search className="h-4 w-4" aria-hidden />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Model, provider or version" aria-label="Search model pricing" />
        </label>
        <div className="pricing-filter-group" aria-label="Model family filter">
          {([
            ["all", "All families"],
            ["openai", "OpenAI"],
            ["claude", "Claude"],
            ["google", "Google"],
            ["copilot", "GitHub-tuned"],
            ["custom", "Custom"],
          ] as Array<[PricingProviderFilter, string]>).map(([filter, label]) => (
            <button key={filter} className={`quick-filter ${providerFilter === filter ? "active" : ""}`} type="button" onClick={() => setProviderFilter(filter)}>
              {label}
            </button>
          ))}
        </div>
        <div className="pricing-filter-group" aria-label="Model view">
          {([
            ["used", "Used models"],
            ["missing", "Used missing prices"],
            ["all", "All models"],
          ] as Array<[PricingViewFilter, string]>).map(([filter, label]) => (
            <button key={filter} className={`quick-filter ${viewFilter === filter ? "active" : ""}`} type="button" onClick={() => setViewFilter(filter)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="pricing-add-row">
        <input className="input" placeholder="Add model id, e.g. gpt-5.5-custom" value={newModel} onChange={(event) => setNewModel(event.target.value)} />
        <button className="button" type="button" onClick={addModel}>Add model</button>
      </div>

      <div className="pricing-meta-row">
        <MiniStat label="Pricing file" value={<span title={pricingPath}>{shortPath(pricingPath)}</span>} />
        <MiniStat label="Models shown" value={`${visibleRows.length} of ${rows.length}`} />
        <MiniStat label="Used models" value={<CountValue value={data.models.length} noun="model" />} />
        <MiniStat label="Hidden unused" value={<CountValue value={Math.max(hiddenUnused - visibleUnused, 0)} noun="model" />} />
      </div>

      <p className="pricing-units-note">All rates are USD per 1M tokens. Open <strong>More rates</strong> on a model for reasoning and cache-write rates.</p>
      <div className="table-wrap settings-table-wrap">
        <table className="pricing-table spacious-pricing-table pricing-cards">
          <thead>
            <tr>
              <th>Model</th>
              <th>Input <small>$/1M</small></th>
              <th>Cached input <small>$/1M</small></th>
              <th>Output <small>$/1M</small></th>
              <th><span className="sr-only">More rates</span></th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => {
              const open = expanded.has(row.model);
              const extraId = `pricing-extra-${row.model.replace(/[^a-z0-9_-]/gi, "-")}`;
              return (
              <React.Fragment key={row.model}>
              <tr className={edited.includes(pricingEditModel(row.model, draft)) ? "pricing-row-edited" : undefined}>
                <td>
                  <div className="pricing-model-cell">
                  <div className="font-medium"><ModelLabel model={row.model} /></div>
                    <div className="pricing-model-meta">
                      {row.model.endsWith("-long-context") ? longContextCardLabel(row.model, data.pricing.contextRules) : warningModels.includes(row.model) ? "Unpriced request model in current scan" : pricingRowUsage(row.model, usedModels, data.models, data.sessions)}
                      {!isLocalZero(row.model) && pricingRowNote(row, draft, data.pricing.defaults, data.pricing.contextRules) ? <span>{pricingRowNote(row, draft, data.pricing.defaults, data.pricing.contextRules)}</span> : null}
                      {pricingFree(row, warningModels, freeModels) ? <span>Free on OpenCode · $0 in current scan</span>
                        : isLocalZero(row.model) ? <span>$0 for {row.model.slice(0, row.model.indexOf("/"))} requests only · <button className="text-button" type="button" aria-label={`Remove the $0 rate for ${row.model}`} onClick={() => removeRow(row.model)}>Remove</button></span>
                          : coveredByLocal(row.model) ? <span>$0 on your local server in current scan</span>
                            : pricingMissing(row) ? <span className="warning-text">Missing price</span> : null}
                      {(localProviders.get(row.model.toLowerCase()) ?? []).filter((provider) => isLocalProvider(provider) && !Object.hasOwn(draft, `${provider}/${row.model.toLowerCase()}`)).map((provider) => (
                        <button key={provider} className="text-button" type="button" title={`Use this only if you run ${provider} yourself. Other providers of ${row.model} are not affected.`} onClick={() => setDraft({ ...draft, [`${provider}/${row.model.toLowerCase()}`]: { inputPerMillion: 0, outputPerMillion: 0, localZero: true } })}>I run {provider} myself: count it as $0</button>
                      ))}
                    </div>
                  </div>
                </td>
                <PriceInput value={row.pricing.inputPerMillion} label="Input" model={row.model} onChange={(value) => updatePrice(row.model, "inputPerMillion", value)} />
                <PriceInput value={row.pricing.cachedInputPerMillion} label="Cached input" model={row.model} onChange={(value) => updatePrice(row.model, "cachedInputPerMillion", value)} />
                <PriceInput value={row.pricing.outputPerMillion} label="Output" model={row.model} onChange={(value) => updatePrice(row.model, "outputPerMillion", value)} />
                <td className="pricing-more-cell">
                  <button className="text-button pricing-more-button" type="button" aria-expanded={open} aria-controls={extraId} aria-label={`${open ? "Hide" : "Show"} more rates for ${row.model}`} onClick={() => toggleExpanded(row.model)}>
                    {open ? "Hide rates" : "More rates"}
                  </button>
                </td>
              </tr>
              {open ? (
                <tr className="pricing-extra-row" id={extraId}>
                  <td colSpan={5}>
                    <div className="pricing-extra-grid">
                      <PriceField value={row.pricing.reasoningOutputPerMillion} label="Reasoning" model={row.model} onChange={(value) => updatePrice(row.model, "reasoningOutputPerMillion", value)} />
                      <PriceField value={row.pricing.cacheCreationInput5mPerMillion ?? row.pricing.cacheCreationInputPerMillion} label="Cache write 5m" model={row.model} onChange={(value) => updatePrice(row.model, "cacheCreationInput5mPerMillion", value)} />
                      <PriceField value={row.pricing.cacheCreationInput1hPerMillion ?? row.pricing.cacheCreationInputPerMillion} label="Cache write 1h" model={row.model} onChange={(value) => updatePrice(row.model, "cacheCreationInput1hPerMillion", value)} />
                      <PriceField value={row.pricing.cacheCreationInput30mPerMillion ?? row.pricing.cacheCreationInputPerMillion} label="Cache write 30m" model={row.model} onChange={(value) => updatePrice(row.model, "cacheCreationInput30mPerMillion", value)} />
                      <PriceField value={row.pricing.cacheCreationInput12hPerMillion ?? row.pricing.cacheCreationInputPerMillion} label="Cache write 12h" model={row.model} onChange={(value) => updatePrice(row.model, "cacheCreationInput12hPerMillion", value)} />
                    </div>
                  </td>
                </tr>
              ) : null}
              </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {visibleRows.length === 0 ? (
        <p className="settings-empty-note">
          {viewFilter === "missing"
            ? "No used models are missing usable rates. If sessions still cannot be priced, review them for missing token splits or missing model metadata."
            : "No models match the current filters."}
        </p>
      ) : null}
      <div className="settings-supporting-copy">
        <p>Haiku 5.5 uses the base card for prompts up to 100K tokens and the separate <code>claude-haiku-5-5-long-context</code> rate card above 100K, selected per request. GPT-6/6.1 and tiered GPT-5.x models use their own <code>-long-context</code> cards for requests above 272K input tokens. Sonnet 4.5 and Sonnet 4 share <code>claude-sonnet-4-5-long-context</code>, their legacy rate for requests above 200K; Sonnet 4.6 and later cost the same at every size. Customizing a GPT, Sonnet 4.5 or Sonnet 4 base card makes it a flat card at every request size; its bundled long-context card no longer applies unless you also edit that card. Long-context cards are pricing assumptions, not provider model IDs. Aggregate-only Haiku usage stays unpriced when request lengths are unknown; aggregate-only GPT, Sonnet 4.5 and Sonnet 4 usage stays at short-context rates and is flagged.</p>
        <p>Bundled rates were reviewed on {data.pricing.info.updatedAt}. Published dated changes take effect on their start date without an update; rates you saved never change.</p>
        {[...new Set(data.pricing.info.scheduledChanges?.map((change) => change.note))].map((note) => {
          const changes = data.pricing.info.scheduledChanges!.filter((change) => change.note === note);
          return <p key={note}>{changes.map((change, index) => <React.Fragment key={change.model}>{index ? ", " : ""}<code>{change.model}</code></React.Fragment>)}: {note}{changes[0]!.apiOnly ? " GitHub Copilot is not affected." : ""}</p>;
        })}
        <p>Models you run yourself have no published price, so they stay unpriced until you choose. A $0 rate applies only to the provider and model you pick, for example <code>ollama/qwen3-coder:30b</code>. Empty or zero rates never count as free, and electricity and hardware are not included.</p>
        <p>Opus 5.6 fast mode has a published rate only on Anthropic-managed Google Cloud. RepoSpend cannot see where a request ran, so those turns stay unpriced. If yours ran there, add <code>claude-opus-5-6-fast-mode</code> with the rates on the <code>claude-opus-5-6-fast-mode-google-cloud</code> card.</p>
        <p>Rates are USD per 1M tokens. Cache writes are priced by the TTL recorded in local usage: Claude 5-minute and 1-hour writes use the 5m and 1h rates, OpenAI 30-minute and 12-hour writes use the 30m and 12h rates, and unsplit cache writes fall back to the generic cache-write rate when present. Saving writes local RepoSpend settings under <code>~/.repospend/</code> unless <code>~/.repospend/config.json</code> sets <code>pricingPath</code>.</p>
        {(data.pricing.info.sourceUrls ?? [{ label: data.pricing.info.sourceName, url: data.pricing.info.sourceUrl }]).map((source) => (
          <a className="text-button" href={source.url} key={source.url}>{source.label}</a>
        ))}
      </div>
      <PricingSaveBar edited={edited} saving={saving} feedback={feedback} onSave={onSave} onReset={onReset} />
    </div>
  );
}

function PricingSaveBar({ edited, saving, feedback, onSave, onReset }: { edited: string[]; saving: boolean; feedback: PricingFeedback | null; onSave: () => Promise<void>; onReset: () => void }) {
  const dirty = edited.length > 0;
  // A save error only matters while there is still something to save; reverting the edits clears it.
  const message = saving
    ? { tone: "info", text: "Saving local pricing…" }
    : demoNow
      ? { tone: "info", text: dirty ? "Demo is read-only: edits are not saved." : "Demo is read-only." }
      : dirty
        ? feedback?.tone === "error" ? feedback : { tone: "info", text: `Unsaved changes to ${count(edited.length, "model")}: ${edited.slice(0, 3).join(", ")}${edited.length > 3 ? "…" : ""}` }
        : feedback && feedback.tone !== "error" ? feedback : { tone: "info", text: "All rates are saved." };
  return (
    <div className={`pricing-save-bar ${dirty ? "pricing-save-bar-dirty" : ""}`} role="region" aria-label="Pricing changes">
      <p className={`pricing-save-status pricing-save-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>{message.text}</p>
      <div className="settings-primary-actions">
        <button className="button" type="button" disabled={!dirty || saving} onClick={onReset}>Reset edits</button>
        <button className="button active-button" type="button" disabled={!!demoNow || !dirty || saving} aria-busy={saving} onClick={() => void onSave()}>{saving ? "Saving…" : "Save pricing"}</button>
      </div>
    </div>
  );
}

function SettingsDataSourcesTab({ data, status, onSaveConfig }: { data: ApiData; status: string | null; onSaveConfig: (config: RepoSpendConfig) => Promise<void> }) {
  const sourceWarnings = data.sources.flatMap((source) => source.warnings);
  const cursorEnabled = cursorSourceEnabled(data);
  const nextCursorConfig: RepoSpendConfig = {
    ...data.config,
    experimentalSources: {
      ...data.config.experimentalSources,
      cursor: !cursorEnabled,
    },
  };
  return (
    <div className="settings-tab-panel">
      <div className="settings-section-header">
        <div>
          <h2>Data sources</h2>
          <p>RepoSpend reads Codex, Claude Code, GitHub Copilot, Antigravity, Gemini CLI, and OpenCode local data read-only, then groups sessions by Git repo where possible and folder/path fallback otherwise.</p>
        </div>
      </div>
      <label className="settings-toggle-card">
        <input
          type="checkbox"
          disabled={!!demoNow} checked={cursorEnabled}
          onChange={() => void onSaveConfig(nextCursorConfig)}
        />
        <span className="settings-toggle-copy">
          <strong>Enable experimental Cursor source</strong>
          <span>Cursor local transcripts often omit reliable tokens, model names, timestamps, and cost. RepoSpend keeps this source off by default because accurate Cursor usage usually requires account-backed usage data rather than local files alone.</span>
        </span>
      </label>
      {status ? <p className="font-semibold text-teal">{status}</p> : null}
      <div className="source-card-grid">
        {data.sourceStats.map((source) => (
          <div className="settings-source-card" key={source.sourceId ?? source.codexHome ?? source.claudeHome ?? source.sessionsPath ?? source.statePath ?? "source"}>
            <div className="settings-source-card-header">
              <div>
                <h3>{source.sourceLabel ?? "Unknown source"}</h3>
                <p title={sourceHomePath(source)}>{shortPath(sourceHomePath(source))}</p>
              </div>
              <span className="status-badge">Read only</span>
            </div>
            <div className="settings-source-metrics">
              <MiniStat label="Session files" value={<CountValue value={source.sessionFileCount} noun="file" />} />
              <MiniStat label="Imported sessions" value={<CountValue value={source.sessionsImported ?? 0} noun="session" />} />
              <MiniStat label="Parse issues" value={source.parseFailureCount ? <CountValue value={source.parseFailureCount} noun="issue" /> : "None"} />
              <MiniStat label="Primary data" value={sourcePrimaryDataFound(source) ? "Found" : "Not found"} />
              {source.sourceId === "cursor" ? <MiniStat label="SQLite/vscdb files" value={<CountValue value={source.databaseFileCount ?? 0} noun="file" />} /> : null}
              {source.sourceId === "copilot" ? <MiniStat label="OTEL files" value={<CountValue value={source.otelFileCount ?? 0} noun="file" />} /> : null}
              {source.sourceId === "copilot" ? <MiniStat label="VS Code transcripts" value={<CountValue value={source.transcriptFileCount ?? 0} noun="file" />} /> : null}
              {source.sourceId === "copilot" ? <MiniStat label="CLI state files" value={<CountValue value={source.sessionStateFileCount ?? 0} noun="file" />} /> : null}
              {source.serviceTier ? <MiniStat label="Service tier" value={<Badge label={serviceTierLabel(source.serviceTier)} title={source.serviceTierDetail} tone={serviceTierTone(source.serviceTier)} />} /> : null}
              <MiniStat label="Read-only status" value="Read only" />
              <MiniStat label={demoNow ? "Sample snapshot" : "Last scan"} value={formatDateTime(source.lastScannedAt)} />
            </div>
            <details className="settings-details">
              <summary>Show detected paths</summary>
              <div className="settings-path-list">
                {sourceDetectedPaths(source, data).map((sourcePath) => (
                  <code key={sourcePath} className="inline-code">{sourcePath}</code>
                ))}
              </div>
            </details>
          </div>
        ))}
      </div>
      {sourceWarnings.length ? <p className="warning-text">{[...new Set(sourceWarnings)].slice(0, 4).join(" · ")}</p> : null}
    </div>
  );
}

function SettingsTokenCountingTab({ data }: { data: ApiData }) {
  const stats = tokenStats(data);
  return (
    <div className="settings-tab-panel">
      <div className="settings-section-header">
        <div>
          <h2>Token counting</h2>
          <p>Token counts come from local Codex, Claude Code, GitHub Copilot, Antigravity, Gemini CLI, and OpenCode data. Those logs may be incomplete, so RepoSpend shows the best available count rather than inventing missing billing details.</p>
        </div>
      </div>
      <TokenAccuracyCard data={data} />
      <section className="settings-info-panel">
        <h2>Comparison notes</h2>
        <p>RepoSpend may differ from ccusage, Tokscale, and similar tools for a few expected reasons:</p>
        <ul className="settings-note-list">
          <li>Claude Desktop/local-agent sessions are included when local files exist; many CLI tools focus on <code>~/.claude/projects</code>.</li>
          <li>Cache reads and cache writes stay under input in RepoSpend totals instead of being added again as separate headline tokens.</li>
          <li>Claude cache writes use the recorded 5-minute or 1-hour TTL rate when that split is present.</li>
          <li>Codex reasoning output is separated from visible output so reasoning is priced once.</li>
        </ul>
      </section>
      <details className="settings-details">
        <summary>Show method breakdown</summary>
        <div className="settings-detail-grid">
          {Object.entries(stats.methodCounts).map(([method, value]) => (
            <MiniStat key={method} label={aggregationMethodLabel(method)} value={<CountValue value={value} noun="session" />} />
          ))}
          {Object.entries(stats.confidenceCounts).map(([confidence, value]) => (
            <MiniStat key={confidence} label={`${confidenceLabel(confidence)} confidence`} value={<CountValue value={value} noun="session" />} />
          ))}
        </div>
      </details>
    </div>
  );
}

function SettingsDataDoctorTab({ data }: { data: ApiData }) {
  const confidence = data.confidence;
  const issueSummary = confidence.issues.length === 1
    ? "1 item needs attention before this scan is fully trustworthy."
    : `${count(confidence.issues.length, "item")} need attention before this scan is fully trustworthy.`;
  return (
    <div className="settings-tab-panel">
      <div className="settings-section-header">
        <div>
          <h2>Data doctor</h2>
          <p>Scan confidence is based on local source discovery, token coverage, pricing coverage, repo grouping, parser issues, and token-counting confidence.</p>
        </div>
        <Badge label={`${confidence.label} confidence`} />
      </div>
      <div className="doctor-score-panel">
        <div>
          <span className="doctor-score-label">Confidence score</span>
          <strong>{confidence.score}/100</strong>
        </div>
        <p>{confidence.issues.length ? issueSummary : "No data-confidence issues detected in the current filtered view."}</p>
      </div>
      <div className="settings-detail-grid">
        <MiniStat label="Token coverage" value={<span>{percent(confidence.tokenDataPct)} · {confidence.tokenDataSessions}/{confidence.sessionCount}</span>} />
        <MiniStat label="Pricing coverage" value={<span>{percent(confidence.pricingCoveragePct)} · {confidence.pricedTokenSessions}/{confidence.tokenDataSessions}</span>} />
        <MiniStat label="High-confidence tokens" value={<span>{percent(confidence.highConfidenceTokenPct)} · {confidence.highConfidenceTokenSessions}/{confidence.tokenDataSessions}</span>} />
        <MiniStat label="Verified repo grouping" value={<span>{percent(confidence.verifiedRepoPct)} · {confidence.verifiedRepoSessions}/{confidence.sessionCount}</span>} />
        <MiniStat label="Partly priced sessions" value={<CountValue value={confidence.partlyPricedSessions} noun="session" />} />
        <MiniStat label="Unpriced token sessions" value={<CountValue value={confidence.unpricedTokenSessions} noun="session" />} />
        <MiniStat label="Missing token sessions" value={<CountValue value={confidence.missingTokenSessions} noun="session" />} />
        <MiniStat label="Unknown surfaces" value={<CountValue value={confidence.unknownSurfaceSessions} noun="session" />} />
        <MiniStat label="Source warnings" value={<CountValue value={confidence.sourceWarningCount} noun="warning" />} />
      </div>
      <div className="confidence-issue-list">
        {confidence.issues.map((issue) => (
          <div className={`confidence-issue-row confidence-${issue.tone}`} key={issue.id}>
            <Badge label={issue.tone} />
            <div>
              <strong>{issue.title}</strong>
              <p>{issue.detail}</p>
              {issue.affectedSessionIds.length ? <span>{count(issue.affectedSessionIds.length, "affected session")}</span> : null}
            </div>
          </div>
        ))}
        {!confidence.issues.length ? <p className="settings-empty-note">Everything RepoSpend can verify locally looks healthy for this filtered view.</p> : null}
      </div>
    </div>
  );
}

function SettingsPrivacyTab() {
  if (demoNow) return (
    <div className="settings-tab-panel">
      <h2>Demo privacy</h2>
      <p>This demo uses fictional sessions and commits, and its limits are simulated. It never scans your coding logs, reads your repositories or checks provider accounts.</p>
      <p>Display preferences stay in this browser. Shared links can include your selected filters.</p>
    </div>
  );
  return (
    <div className="settings-tab-panel">
      <div className="settings-section-header">
        <div>
          <h2>Privacy</h2>
          <p>Your history stays on this computer. RepoSpend has no telemetry, login or cloud sync.</p>
        </div>
      </div>
      <div className="privacy-grid">
        <InfoPanel title="Your history stays on this computer" text="Scans read files on this machine. RepoSpend never uploads prompts, code, session content, token counts or settings." />
        <InfoPanel title="We only check your limits" text="RepoSpend checks your subscription limits when the dashboard opens, every minute while it’s open on any page and when you refresh on Capacity. Terminal reports and the demo never check. Your signed-in tools may contact their providers and update their own local data. No AI responses are requested." />
        <InfoPanel title="Read-only source logs" text="Usage scans leave local AI coding tool files unchanged. Experimental sources stay off unless enabled in Data Sources." />
        <InfoPanel title="Read-only Git history" text="Cost lab reads local commit times and subjects for repos it already detected, to estimate spend per commit. It never writes to repositories or contacts remotes." />
      </div>
    </div>
  );
}

function SettingsAdvancedTab({
  data,
  filterSortMode,
  setFilterSortMode,
  displaySettings,
  setDisplaySettings,
  onClearLocalData,
  onClearParseCache,
}: {
  data: ApiData;
  filterSortMode: FilterSortMode;
  setFilterSortMode: (mode: FilterSortMode) => void;
  displaySettings: DisplaySettings;
  setDisplaySettings: (settings: Partial<DisplaySettings>) => void;
  onClearLocalData: () => Promise<void>;
  onClearParseCache: () => Promise<void>;
}) {
  const stats = tokenStats(data);
  return (
    <div className="settings-tab-panel">
      <div className="settings-section-header">
        <div>
          <h2>Advanced</h2>
          <p>Operational details and local dashboard preferences.</p>
        </div>
      </div>
      <div className="advanced-settings-grid">
        <div className="settings-subsection">
          <h3>Dashboard preferences</h3>
          <div className="settings-control-grid">
            <label className="field">
              <span><Filter className="h-4 w-4" />Filter order</span>
              <select value={filterSortMode} onChange={(event) => setFilterSortMode(event.target.value as FilterSortMode)}>
                <option value="usage">Usage, high to low</option>
                <option value="name">Name, A to Z</option>
              </select>
            </label>
            <LimitSelect
              label="Chart groups"
              value={displaySettings.chartGroupLimit}
              options={chartLimitOptions}
              onChange={(value) => setDisplaySettings({ chartGroupLimit: value })}
            />
            <LimitSelect
              label="Rows per page"
              value={displaySettings.tablePageSize}
              options={pageSizeOptions}
              onChange={(value) => setDisplaySettings({ tablePageSize: value })}
            />
            <label className="settings-toggle-card">
              <input
                type="checkbox"
                checked={displaySettings.splitSourceApps}
                onChange={(event) => setDisplaySettings({ splitSourceApps: event.target.checked })}
              />
              <span className="settings-toggle-copy">
                <strong>Split apps / surfaces by provider</strong>
                <span>Shows VS Code and Terminal as separate entries for each AI provider instead of grouping them together.</span>
              </span>
            </label>
          </div>
        </div>

        <div className="settings-subsection">
          <div className="panel-inline-heading">
            <Database className="h-4 w-4 text-teal" aria-hidden />
            <h3>Parser Health</h3>
          </div>
          <div className="parser-health-grid mt-3">
            <MiniStat label="Session files scanned" value={<CountValue value={data.scan.sessionFileCount} noun="file" />} />
            <MiniStat label="Sessions imported" value={<CountValue value={data.scan.sessionCount} noun="session" />} />
            <MiniStat label="Sessions skipped" value={<CountValue value={data.scan.zeroTokenSessionCount} noun="session" />} />
            <MiniStat label="Parse issues" value={<CountValue value={data.scan.parseFailureCount} noun="issue" />} />
            <MiniStat label="Token checkpoints found" value={<CountValue value={stats.tokenSnapshots} noun="checkpoint" />} />
            <MiniStat label="Sessions with token data" value={<CountValue value={stats.sessionsWithTokenData} noun="session" />} />
            <MiniStat label="Missing token data" value={<CountValue value={stats.sessionsMissingTokenData} noun="session" />} />
            <MiniStat label={demoNow ? "Sample snapshot" : "Last scan"} value={formatDateTime(data.scan.lastScannedAt)} />
          </div>
        </div>
      </div>

      <div className="panel settings-cache-zone p-4">
        <div>
          <h2>Parse cache</h2>
          <p>
            RepoSpend caches parsed session summaries under <code>~/.repospend/cache</code> so unchanged local transcripts load quickly. Clear this cache to force a full reparse without removing pricing or source settings.
          </p>
        </div>
        <button
          className="button"
          type="button"
          disabled={!!demoNow} onClick={() => void onClearParseCache()}
        >
          Clear parse cache
        </button>
      </div>

      <div className="panel red-zone settings-danger-zone p-4">
        <div>
          <h2>Danger zone</h2>
          <p>
            This removes saved views and display preferences in this browser and RepoSpend data under <code>~/.repospend/</code>. It does not touch Codex logs in <code>~/.codex</code> or Claude Code logs in <code>~/.claude</code>.
          </p>
        </div>
        <button
          disabled={!!demoNow} className="button danger-button"
          type="button"
          onClick={() => {
            if (window.confirm("Clear saved views, browser preferences and RepoSpend data under ~/.repospend? Codex and Claude Code source data will not be touched.")) {
              void onClearLocalData();
            }
          }}
        >
          Clear local RepoSpend data
        </button>
      </div>
    </div>
  );
}

function InfoPanel({ title, text }: { title: string; text: string }) {
  return (
    <div className="settings-info-panel">
      <h2>{title}</h2>
      <p>{text}</p>
    </div>
  );
}

function DemoBanner() {
  const [open, setOpen] = React.useState(false);
  const [copyState, setCopyState] = React.useState("Copy command");
  return <aside className="demo-note" aria-label="Demo workspace">
    <strong>Demo</strong>
    <span>Fictional usage and quotas · Dec 9–15, 2026</span>
    <a href="/">Reset demo filters</a>
    <button type="button" className="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? "Hide instructions" : "Run on your machine →"}
    </button>
    {open && <div className="demo-install">
      <span>Run in a terminal with Node.js 22.12+. Open your busiest repository, then inspect its largest session. If no sessions appear, run npx repospend doctor.</span>
      <code>npx repospend</code>
      <button className="button" type="button" onClick={async () => {
        try { await navigator.clipboard.writeText("npx repospend"); setCopyState("Copied"); }
        catch { setCopyState("Select the command to copy"); }
      }}>{copyState}</button>
    </div>}
  </aside>;
}

function SettingsPage({
  data,
  draft,
  setDraft,
  pricingEdited,
  pricingSaving,
  pricingFeedback,
  status,
  filterSortMode,
  setFilterSortMode,
  displaySettings,
  setDisplaySettings,
  onSave,
  onReset,
  onSaveConfig,
  onClearLocalData,
  onClearParseCache,
  onReviewUnpricedSessions,
  onRescan,
}: {
  data: ApiData;
  draft: Record<string, ModelPricing>;
  setDraft: (draft: Record<string, ModelPricing>) => void;
  pricingEdited: string[];
  pricingSaving: boolean;
  pricingFeedback: PricingFeedback | null;
  status: string | null;
  filterSortMode: FilterSortMode;
  setFilterSortMode: (mode: FilterSortMode) => void;
  displaySettings: DisplaySettings;
  setDisplaySettings: (settings: Partial<DisplaySettings>) => void;
  onSave: () => Promise<void>;
  onReset: () => void;
  onSaveConfig: (config: RepoSpendConfig) => Promise<void>;
  onClearLocalData: () => Promise<void>;
  onClearParseCache: () => Promise<void>;
  onReviewUnpricedSessions: () => void;
  onRescan: () => void;
}) {
  const [activeTab, setActiveTab] = React.useState<SettingsTab>("pricing");

  return (
    <section className="settings-page mt-4">
      {demoNow && <p className="scope-note">Demo settings are read-only. Display preferences stay in this browser.</p>}
      <SettingsStatusBanner data={data} onRescan={onRescan} onOpenSources={() => setActiveTab("sources")} />
      <div className="settings-tabs" role="tablist" aria-label="Settings sections">
        {settingsTabs.map((tab) => (
          <button
            key={tab.id}
            className={`settings-tab ${activeTab === tab.id ? "active" : ""}`}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div className="panel settings-panel">
        {activeTab === "subscriptions" && <SubscriptionPolicy />}
        {activeTab === "about" && (
          <section className="settings-tab-panel">
            <h2 className="font-semibold">RepoSpend {data.appVersion && `v${data.appVersion}`}</h2>
            <p className="text-sm text-slate-400">Your history stays on this computer. Project links open in a new tab.</p>
            <div className="grid max-w-xl gap-2 sm:grid-cols-2">
              <QuickLink href="https://github.com/mehmetdemircs/RepoSpend" label="GitHub repo" icon={<Github className="h-4 w-4" aria-hidden />} tone="github" />
              <QuickLink href="https://github.com/mehmetdemircs/RepoSpend/issues/new?template=weekly_feedback.yml" label="Public feedback · omit private details" icon={<Github className="h-4 w-4" aria-hidden />} tone="github" />
              <QuickLink href="https://github.com/mehmetdemircs/RepoSpend/blob/main/CHANGELOG.md" label="Changelog" icon={<Info className="h-4 w-4" aria-hidden />} tone="github" />
              <QuickLink href="https://www.npmjs.com/package/repospend" label="npm package" icon={<NpmIcon />} tone="npm" />
            </div>
          </section>
        )}
        {activeTab === "pricing" ? (
          <SettingsPricingTab data={data} draft={draft} setDraft={setDraft} edited={pricingEdited} saving={pricingSaving} feedback={pricingFeedback} onSave={onSave} onReset={onReset} onReviewUnpricedSessions={onReviewUnpricedSessions} />
        ) : null}
        {activeTab === "sources" ? <SettingsDataSourcesTab data={data} status={status} onSaveConfig={onSaveConfig} /> : null}
        {activeTab === "doctor" ? <SettingsDataDoctorTab data={data} /> : null}
        {activeTab === "tokens" ? <SettingsTokenCountingTab data={data} /> : null}
        {activeTab === "privacy" ? <SettingsPrivacyTab /> : null}
        {activeTab === "advanced" ? (
          <SettingsAdvancedTab
            data={data}
            filterSortMode={filterSortMode}
            setFilterSortMode={setFilterSortMode}
            displaySettings={displaySettings}
            setDisplaySettings={setDisplaySettings}
            onClearLocalData={onClearLocalData}
            onClearParseCache={onClearParseCache}
          />
        ) : null}
      </div>
    </section>
  );
}

function PriceField({ value, label, model, onChange }: { value: number | undefined; label: string; model: string; onChange: (value: string) => void }) {
  return (
    <label className="price-field">
      <span>{label} <small>$/1M</small></span>
      <input className="price-input" aria-label={`${model} ${label} rate, USD per 1M tokens`} min="0" step="0.001" type="number" inputMode="decimal" value={value ?? ""} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function PriceInput({ value, label, model, onChange }: { value: number | undefined; label: string; model: string; onChange: (value: string) => void }) {
  return (
    <td data-label={label}>
      <input className="price-input" aria-label={`${model} ${label} rate, USD per 1M tokens`} min="0" step="0.001" type="number" inputMode="decimal" value={value ?? ""} onChange={(event) => onChange(event.target.value)} />
    </td>
  );
}

function SessionColumnPicker({ columns, setColumns }: { columns: SessionColumnKey[]; setColumns: React.Dispatch<React.SetStateAction<SessionColumnKey[]>> }) {
  const [open, setOpen] = React.useState(false);
  const grouped = React.useMemo(() => {
    return sessionColumnOptions.reduce<Record<string, Array<(typeof sessionColumnOptions)[number]>>>((groups, option) => {
      groups[option.group] = groups[option.group] ? [...(groups[option.group] ?? []), option] : [option];
      return groups;
    }, {});
  }, []);
  const toggle = (key: SessionColumnKey) => {
    setColumns((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
  };
  return (
    <div className="column-menu-wrap">
      <button className="button" type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <Columns3 className="h-4 w-4" aria-hidden />
        Columns
      </button>
      {open ? (
        <div className="column-menu" role="menu">
          <div className="column-menu-header">
            <span>Visible columns</span>
            <button className="text-button" type="button" onClick={() => setColumns(defaultSessionColumns)}>Reset</button>
          </div>
          {Object.entries(grouped).map(([group, options]) => (
            <div className="column-menu-group" key={group}>
              <div className="column-menu-label">{group}</div>
              {options.map((option) => (
                <label className="column-menu-option" key={option.key}>
                  <input type="checkbox" checked={columns.includes(option.key)} onChange={() => toggle(option.key)} />
                  <span>{option.label}</span>
                </label>
              ))}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function SessionsPage({ data, displaySettings, setDisplaySettings, onOpenSession, searchIntent, onSearchIntentConsumed }: { data: ApiData; displaySettings: DisplaySettings; setDisplaySettings: (settings: Partial<DisplaySettings>) => void; onOpenSession: (sessionId: string) => void; searchIntent?: SessionSearchIntent | null; onSearchIntentConsumed: () => void }) {
  const [search, setSearch] = React.useState("");
  const [quickFilter, setQuickFilter] = React.useState<QuickSessionFilter | "">("");
  const [visibleColumns, setVisibleColumns] = React.useState<SessionColumnKey[]>(()=>{
    try {
      // v2: the old key stored the previous default for everyone who never chose columns; customised lists carry over.
      return savedSessionColumns(localStorage.getItem(preferenceKey("repospend.columns.v2")), localStorage.getItem(preferenceKey("repospend.columns")));
    } catch { return defaultSessionColumns; }
  });
  React.useEffect(()=>{try{localStorage.setItem(preferenceKey("repospend.columns.v2"),JSON.stringify(visibleColumns))}catch{/* optional */}},[visibleColumns]);
  React.useEffect(() => {
    if (!searchIntent) return;
    setSearch(searchIntent.search);
    setQuickFilter("");
    onSearchIntentConsumed();
  }, [onSearchIntentConsumed, searchIntent]);
  const filteredSessions = React.useMemo(
    () => data.sessions.filter((session) => sessionMatchesSearch(session, search) && sessionMatchesQuickFilter(session, quickFilter)),
    [data.sessions, quickFilter, search],
  );
  const filteredTokens = filteredSessions.reduce((sum, session) => sum + session.totalTokens, 0);
  const filteredCost = sessionCostTotal(filteredSessions);
  const filteredCommands = filteredSessions.reduce((sum, session) => sum + (session.shellCommandCount ?? 0), 0);
  const filteredEdits = filteredSessions.reduce((sum, session) => sum + (session.fileEditCount ?? 0), 0);
  const filteredReviewSessions = filteredSessions.filter(sessionNeedsCommandReview).length;
  const costOutlierThreshold = React.useMemo(() => sessionCostOutlierThreshold(filteredSessions), [filteredSessions]);
  const costOutlierCount = filteredSessions.filter((session) => isCostOutlier(session, costOutlierThreshold)).length;
  // Phones start with secondary metrics and quick filters collapsed so results sit near the top.
  const phone = usePhoneLayout();
  const [moreStats, setMoreStats] = React.useState(false);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const quickOptions: Array<{ value: QuickSessionFilter; label: string }> = [
    { value: "highToken", label: "1M+ tokens" },
    { value: "long", label: "1h or longer" },
    { value: "mixed", label: "Mixed models" },
    { value: "expensive", label: "$10+ API equiv." },
    { value: "failedCommands", label: "Possible failed commands" },
    { value: "noEdits", label: "No edits" },
    { value: "completed", label: "Completed" },
    { value: "partial", label: "Partial" },
    { value: "vscode", label: "VS Code" },
    { value: "terminal", label: "Terminal" },
    { value: "unknownSurface", label: "Unknown surface" },
  ];
  return (
    <section className="mt-4 space-y-4">
      <div className="page-summary-panel" id="session-summary-stats">
        <MiniStat label="Loaded sessions" value={<CountValue value={filteredSessions.length} noun="session" />} />
        <MiniStat label="Total tokens" value={<TokenValue value={filteredTokens} />} />
        <MiniStat label="API-equivalent cost" value={<CostValue value={filteredCost.estimatedCostUsd} breakdown={filteredCost} />} />
        {!phone || moreStats ? (
          <>
            <MiniStat label="Sessions with command issues" value={<CountValue value={filteredReviewSessions} noun="session" />} />
            <MiniStat label="File edits detected" value={<CountValue value={filteredEdits} noun="edit" />} />
            <MiniStat label="Commands run" value={<CountValue value={filteredCommands} noun="command" />} />
          </>
        ) : null}
      </div>
      {phone ? (
        <button className="text-button mobile-disclosure" type="button" aria-expanded={moreStats} aria-controls="session-summary-stats" onClick={() => setMoreStats(!moreStats)}>
          {moreStats ? "Fewer metrics" : "More metrics"}
        </button>
      ) : null}

      <div className="panel overflow-hidden">
        <div className="panel-heading">
          <div>
            <h2>Session Inventory</h2>
            <p className="text-sm text-slate-600">Local metadata parsed from source threads and session files.</p>
          </div>
          <div className="panel-actions">
            <button className="button" type="button" onClick={() => exportSessionsCsv(filteredSessions)}>
              <Download className="h-4 w-4" aria-hidden />
              Export CSV
            </button>
            <SessionColumnPicker columns={visibleColumns} setColumns={setVisibleColumns} />
          </div>
        </div>
        <div className="session-controls">
          <label className="search-field">
            <Search className="h-4 w-4" aria-hidden />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search sessions..." />
          </label>
          {phone ? (
            <button className="button mobile-disclosure" type="button" aria-expanded={filtersOpen} aria-controls="session-quick-filters" onClick={() => setFiltersOpen(!filtersOpen)}>
              <Filter className="h-4 w-4" aria-hidden />
              Quick filters{quickFilter ? `: ${quickOptions.find((option) => option.value === quickFilter)?.label ?? ""}` : ""}
            </button>
          ) : null}
          {!phone || filtersOpen ? (
          <div className="quick-filter-row" id="session-quick-filters">
            <button className={`quick-filter ${quickFilter === "" ? "active" : ""}`} type="button" onClick={() => setQuickFilter("")}>All</button>
            {quickOptions.map((option) => {
              const countForFilter = data.sessions.filter((session) => sessionMatchesQuickFilter(session, option.value)).length;
              // Phones skip empty filters to keep results near the top; desktop keeps them for orientation.
              if (phone && countForFilter === 0 && quickFilter !== option.value) return null;
              return (
                <button
                  className={`quick-filter ${quickFilter === option.value ? "active" : ""}`}
                  disabled={countForFilter === 0}
                  key={option.value}
                  type="button"
                  onClick={() => setQuickFilter(option.value)}
                  title={countForFilter === 0 ? "No matching sessions in this view" : `${countForFilter} matching sessions`}
                >
                  {option.label} <span className="quick-filter-count">{compactNumber(countForFilter)}</span>
                </button>
              );
            })}
          </div>
          ) : null}
          <ResultsSummary shown={filteredSessions.length} total={data.sessions.length} itemLabel="sessions" />
          {costOutlierCount > 0 ? (
            <div className="session-table-legend" aria-label="Session table legend">
              <span className="session-legend-item">
                <span className="session-legend-swatch session-legend-cost" aria-hidden />
                {count(costOutlierCount, "cost outlier")}
              </span>
            </div>
          ) : null}
        </div>
        {filteredSessions.length ? (
          <SessionsTable
            sessions={filteredSessions}
            pageSize={displaySettings.tablePageSize}
            onSelectSession={onOpenSession}
            visibleColumns={visibleColumns}
            onPageSizeChange={(value) => setDisplaySettings({ tablePageSize: value })}
          />
        ) : <EmptyPanel title="No sessions matched this filter." text="Try clearing the search box, quick filter, or top dashboard filters." />}
      </div>
    </section>
  );
}

function ReposPage({ data, onSelectRepo, selectedRepo, displaySettings, setDisplaySettings }: { data: ApiData; onSelectRepo: (repoId: string) => void; selectedRepo: string | null; displaySettings: DisplaySettings; setDisplaySettings: (settings: Partial<DisplaySettings>) => void }) {
  const rows = repoRows(data);
  const [rankMetric,rankBy]=React.useState<MetricKey>("totalTokens");
  const topRepo = rows[0];
  const reposWithIssues = rows.filter((repo) => repo.failedCommandCount > 0).length;
  const missingPricingSessions = data.sessions.filter((session) => unpricedTokensOf(session) > 0).length;
  const topRepoShare = topRepo && data.summary.estimatedCostUsd ? (topRepo.estimatedCostUsd ?? 0) / data.summary.estimatedCostUsd : 0;
  return (
    <section className="mt-4 space-y-4">
      <div className="page-summary-panel">
        <MiniStat label="Repos / folders discovered" value={<CountValue value={rows.length} noun="item" />} />
        <MiniStat label="Top estimated cost repo / folder" value={topRepo?.estimatedCostUsd!==undefined ? topRepo.label : "None"} />
        <MiniStat label="Share of known estimate" value={topRepo?.estimatedCostUsd!==undefined && data.summary.estimatedCostUsd?<PercentValue value={topRepoShare} />:"—"} />
        <MiniStat label="Repos / folders with possible failed commands" value={<CountValue value={reposWithIssues} noun="item" />} />
        <MiniStat label="Sessions with unpriced tokens" value={<CountValue value={missingPricingSessions} noun="session" />} />
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Select icon={<Calculator />} label="Rank by" value={rankMetric} onChange={v=>rankBy(v as MetricKey)} options={metricOptions}/>
        <small className="text-slate-400">Table trends show tokens over up to 30 active UTC days</small>
      </div>
      <Rankings data={data} metric={rankMetric} onPick={onSelectRepo}/>
      <div className="panel overflow-hidden">
        <div className="panel-heading">
          <div>
            <h2>Repos / folders</h2>
            <p className="text-sm text-slate-600">Compare local AI coding usage by confirmed Git repo root or inferred folder. Nested working directories are merged into their parent repo/folder when a Git root is available.</p>
          </div>
          <div className="panel-actions">
            <button className="button" type="button" onClick={() => exportReposCsv(rows)}>
              <Download className="h-4 w-4" aria-hidden />
              Export CSV
            </button>
            <ResultsSummary shown={rows.length} total={rows.length} itemLabel="repos / folders" />
          </div>
        </div>
        <RepoTable
          repos={rows}
          onSelect={onSelectRepo}
          selectedRepo={selectedRepo}
          pageSize={displaySettings.tablePageSize}
          {...(rows.length > 25 ? { onPageSizeChange: (value: number) => setDisplaySettings({ tablePageSize: value }) } : {})}
        />
      </div>
    </section>
  );
}


function ModelsPage({
  data,
  displaySettings,
  setDisplaySettings,
  onOpenRepo,
  onOpenSession,
  onFilterModel,
}: {
  data: ApiData;
  displaySettings: DisplaySettings;
  setDisplaySettings: (settings: Partial<DisplaySettings>) => void;
  onOpenRepo: (repoId: string) => void;
  onOpenSession: (sessionId: string) => void;
  onFilterModel: (modelId: string) => void;
}) {
  const [modelMetric, setModelMetric] = React.useState<MetricKey>("totalTokens");
  const rows = React.useMemo(()=>modelUsageRows(data),[data]);
  const topModel = rows[0];
  const modelsWithUnknownCost = rows.filter((model) => unpricedTokensOf(model) > 0).length;
  const bestCache = [...rows].sort((a, b) => b.cacheRate - a.cacheRate)[0];
  const topInputModel = [...rows].sort((a, b) => b.inputTokens - a.inputTokens)[0];
  const topCachedModel = [...rows].sort((a, b) => b.cachedInputTokens - a.cachedInputTokens)[0];
  const topOutputModel = [...rows].sort((a, b) => b.outputTokens - a.outputTokens)[0];
  const topReasoningModel = [...rows].sort((a, b) => b.reasoningTokens - a.reasoningTokens)[0];
  const modelShareRows = React.useMemo(
    () => [...rows]
      .map((row) => ({ id: row.id, label: row.label, value: metricValue(row, modelMetric) }))
      .filter((row) => row.value > 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, displaySettings.chartGroupLimit),
    [displaySettings.chartGroupLimit, modelMetric, rows],
  );
  const modelShareTotal = React.useMemo(() => rows.reduce((sum, row) => sum + Math.max(metricValue(row, modelMetric), 0), 0), [modelMetric, rows]);
  return (
    <section className="mt-4 space-y-4">
      <div className="page-summary-panel">
        <MiniStat label="Models used" value={<CountValue value={rows.length} noun="model" />} />
        <MiniStat label="Top estimated cost model" value={topModel?.estimatedCostUsd!==undefined ? <ModelLabel model={topModel.label} /> : "None"} />
        <MiniStat label="Share of known estimate" value={topModel?.estimatedCostUsd!==undefined && data.summary.estimatedCostUsd ? <PercentValue value={topModel.estimatedCostUsd / data.summary.estimatedCostUsd} /> : "—"} />
        <MiniStat label="Best cache reuse" value={bestCache && bestCache.cacheRate > 0 ? <span>{bestCache.label} · <PercentValue value={bestCache.cacheRate} /></span> : "None"} />
        <MiniStat label="Models with unpriced tokens" value={<CountValue value={modelsWithUnknownCost} noun="model" />} />
      </div>

      <div className="grid gap-4">
        <div className="panel model-shape-panel">
          <div className="panel-heading">
            <div>
              <h2>Model distribution</h2>
              <p className="text-sm text-slate-600">Share of {metricLabel(modelMetric).toLowerCase()} in this filtered view. Select a model to filter the dashboard.</p>
            </div>
            <div className="panel-actions">
              <Select
                icon={<Calculator />}
                label="Chart metric"
                value={modelMetric}
                onChange={(value) => setModelMetric(value as MetricKey)}
                options={metricOptions}
              />
            </div>
          </div>
          <ModelShareList onPick={onFilterModel} rows={modelShareRows} total={modelShareTotal} metric={modelMetric} />
          <div className="model-shape-list">
            <MiniStat label="Highest input" value={topInputModel ? <span>{topInputModel.label} · <TokenValue value={topInputModel.inputTokens} /></span> : "None"} />
            <MiniStat label="Largest cached input" value={topCachedModel && topCachedModel.cachedInputTokens > 0 ? <span>{topCachedModel.label} · <TokenValue value={topCachedModel.cachedInputTokens} /></span> : "None"} />
            <MiniStat label="Highest output" value={topOutputModel ? <span>{topOutputModel.label} · <TokenValue value={topOutputModel.outputTokens} /></span> : "None"} />
            <MiniStat label="Highest reasoning" value={topReasoningModel && topReasoningModel.reasoningTokens > 0 ? <span>{topReasoningModel.label} · <TokenValue value={topReasoningModel.reasoningTokens} /></span> : "None"} />
          </div>
        </div>
      </div>
      <ModelComparison data={data} rows={rows}>{filtered=>(

      <div className="panel overflow-hidden">
        <div className="panel-heading">
          <div>
            <h2>Models</h2>
            <p className="text-sm text-slate-600">Compare each model by input tokens, cached input, output, reasoning, sessions, API-equivalent cost, cache reuse, and repo concentration.</p>
          </div>
          <div className="panel-actions">
            <LimitSelect label="Rows" value={displaySettings.tablePageSize} options={pageSizeOptions} onChange={(value) => setDisplaySettings({ tablePageSize: value })} />
            <ResultsSummary shown={filtered.length} total={rows.length} itemLabel="models" />
          </div>
        </div>
        <ModelTable rows={filtered} pageSize={displaySettings.tablePageSize} onOpenRepo={onOpenRepo} onOpenSession={onOpenSession} onFilterModel={onFilterModel} />
      </div>
      )}</ModelComparison>
    </section>
  );
}

function drillBar(onPick:(id:string)=>void, metric:MetricKey) {
  return (props:unknown) => {
    const {x,y,width,height,fill,payload} = props as {
      x:number; y:number; width:number; height:number; fill:string; payload:UsageGroup;
    };
    const rect = <Rectangle x={x} y={y} width={width} height={height} fill={fill}/>;
    if(!payload || payload.id==="__other") return rect;
    const open=()=>onPick(payload.id);
    return <g role="button" className="drill-bar" tabIndex={0}
      aria-label={payload.label+" · "+formatTimelineMetric(metric,timelineMetricValue(payload,metric))}
      onClick={open} onKeyDown={e=>activateClickableRow(e,open)}>{rect}</g>;
  };
}

function ModelShareList({ rows, total, metric, onPick }: { onPick:(id:string)=>void; rows: Array<{ id: string; label: string; value: number }>; total: number; metric: MetricKey }) {
  if (!rows.length || total <= 0) {
    return <p className="model-share-empty">No positive values for this metric.</p>;
  }
  return (
    <div className="model-share-list">
      {rows.map((row) => {
        const share = row.value / total;
        const valueLabel = formatTimelineMetric(metric, row.value);
        return (
          <div className="model-share-row" key={row.id} tabIndex={0} role="button" onClick={()=>onPick(row.id)} onKeyDown={e=>activateClickableRow(e,()=>onPick(row.id))}>
            <div className="model-share-copy">
              <ModelLabel model={row.label} />
              <strong>{valueLabel}</strong>
            </div>
            <div className="model-share-track" aria-hidden>
              <div style={{ width: `${Math.max(1, Math.min(share * 100, 100))}%` }} />
            </div>
            <span>{percent(share)}</span>
          </div>
        );
      })}
    </div>
  );
}

function ModelTable({
  rows,
  pageSize,
  onOpenRepo,
  onOpenSession,
  onFilterModel,
}: {
  rows: ModelUsageRow[];
  pageSize: number;
  onOpenRepo: (repoId: string) => void;
  onOpenSession: (sessionId: string) => void;
  onFilterModel: (modelId: string) => void;
}) {
  const [sort, setSort] = React.useState<{ key: ModelSortKey; direction: SortDirection }>({ key: "cost", direction: "desc" });
  const sortedRows = React.useMemo(() => sortModelRows(rows, sort), [rows, sort]);
  const pager = usePagination(sortedRows, pageSize);
  return (
    <div className="table-wrap">
      <table className="model-table table-cards">
        <thead>
          <tr>
            <SortableTh label="Model" column="model" sort={sort} setSort={setSort} />
            <th className="col-detail">Provider</th>
            <SortableTh label="API-equivalent cost" column="cost" sort={sort} setSort={setSort} />
            <SortableTh label="Total tokens" column="tokens" sort={sort} setSort={setSort} />
            <SortableTh label="Total input" column="input" sort={sort} setSort={setSort} className="col-detail" />
            <SortableTh label="Cached input" column="cached" sort={sort} setSort={setSort} className="col-detail" />
            <SortableTh label="Output" column="output" sort={sort} setSort={setSort} className="col-detail" />
            <SortableTh label="Reasoning" column="reasoning" sort={sort} setSort={setSort} className="col-detail" />
            <SortableTh label="Sessions" column="sessions" sort={sort} setSort={setSort} />
            <SortableTh label="Cache hit" column="cache" sort={sort} setSort={setSort} />
            <SortableTh label="Top repo / folder" column="repo" sort={sort} setSort={setSort} />
            <SortableTh label="Latest activity" column="activity" sort={sort} setSort={setSort} />
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {pager.items.map((model) => (
            <tr key={model.id}>
              <td className="font-medium"><ModelLabel model={model.label} /></td>
              <td className="col-detail" data-label="Provider"><Badge label={model.providerLabel} /></td>
              <td data-label="API-equivalent cost"><CostValue value={model.estimatedCostUsd} breakdown={model} /></td>
              <td data-label="Total tokens"><TokenValue value={model.totalTokens} showUnit={false} /></td>
              <td className="col-detail" data-label="Total input"><TokenValue value={model.inputTokens} showUnit={false} /></td>
              <td className="col-detail" data-label="Cached input"><TokenValue value={model.cachedInputTokens} showUnit={false} /></td>
              <td className="col-detail" data-label="Output"><TokenValue value={model.outputTokens} showUnit={false} /></td>
              <td className="col-detail" data-label="Reasoning"><TokenValue value={model.reasoningTokens} showUnit={false} /></td>
              <td data-label="Sessions"><CountValue value={model.sessionCount} noun="session" showUnit={false} /></td>
              <td data-label="Cache hit"><PercentValue value={model.cacheRate} /></td>
              <td data-label="Top repo / folder">
                {model.topRepo ? (
                  <button className="row-link-button" type="button" onClick={() => onOpenRepo(model.topRepo!.id)}>
                    <RepoLabel name={model.topRepo.label} verified={model.topRepo.verified === true} />
                  </button>
                ) : "None"}
              </td>
              <td data-label="Latest activity">
                {model.latestSession ? (
                  <button className="row-link-button" type="button" onClick={() => onOpenSession(model.latestSession!.id)}>
                    {relativeTimeLabel(model.latestSession.startedAt ?? model.latestSession.endedAt)}
                  </button>
                ) : "Unknown"}
              </td>
              <td data-label="Action">
                <button className="button compact-button" type="button" aria-label={`Filter dashboard to ${model.label}`} onClick={() => onFilterModel(model.id)}>
                  Filter
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <PaginationControls page={pager.page} pageCount={pager.pageCount} total={sortedRows.length} pageSize={pageSize} onPageChange={pager.setPage} />
    </div>
  );
}

function RepoDetailPage({ data, selectedRepo, dateRangeLabel, pageSize, onBack, onOpenSession }: { data: ApiData; selectedRepo: string | null; dateRangeLabel: string; pageSize: number; onBack: () => void; onOpenSession: (sessionId: string) => void }) {
  const rows = repoRows(data);
  const selected = selectedRepo ? rows.find((repo) => repo.id === selectedRepo) : undefined;
  return (
    <section className="mt-4 space-y-4">
      <button className="text-button" type="button" onClick={onBack}>Back to repos / folders</button>
      <RepoDetail repo={selected} sessions={selected?.sessions ?? []} allRepos={rows} data={data} dateRangeLabel={dateRangeLabel} pageSize={pageSize} onOpenSession={onOpenSession} />
    </section>
  );
}

function activateClickableRow(event: React.KeyboardEvent, action: () => void) {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  action();
}

type CommandIssueSampleView = NonNullable<Session["commandIssueSamples"]>[number];

function primaryCommandIssue(session: Session): CommandIssueSampleView | undefined {
  const samples = session.commandIssueSamples ?? [];
  return samples.find((issue) => issue.severity === "critical" || issue.severity === "warning") ?? samples[0];
}

function sortCommandReviewSessions(sessions: Session[]): Session[] {
  return [...sessions].sort((a, b) => {
    const issueDelta = importantCommandFailures(b) - importantCommandFailures(a);
    if (issueDelta !== 0) return issueDelta;
    const clusterDelta = (b.repeatedFailureClusters ?? 0) - (a.repeatedFailureClusters ?? 0);
    if (clusterDelta !== 0) return clusterDelta;
    return b.totalTokens - a.totalTokens;
  });
}

function commandIssueDisplayText(issue: CommandIssueSampleView): string {
  const command = issue.command.trim();
  if (!command || command.startsWith("{") || command.startsWith("[") || command.includes('"timestamp"')) {
    return `${failureTypeLabel(issue.category)} signal`;
  }
  return shortCommand(command);
}

function commandIssueTitle(issue: CommandIssueSampleView): string {
  const command = issue.command.trim();
  if (!command || command.startsWith("{") || command.startsWith("[") || command.includes('"timestamp"')) {
    return issue.reason;
  }
  return `${command}\n${issue.reason}`;
}

function CommandReviewEvidence({ session, issues }: { session: Session; issues: CommandIssueSampleView[] }) {
  const possibleFailures = importantCommandFailures(session);
  return (
    <div className="command-review-evidence">
      <p>
        RepoSpend flagged {count(possibleFailures, "possible failed command")} from local command/tool records. Review this evidence before treating it as a repo bug.
      </p>
      {issues.length ? (
        <div className="space-y-2">
          {issues.map((issue, index) => (
            <div className="issue-row" key={`${issue.command}-${index}`}>
              <div>
                <div className="font-mono text-xs text-slate-100" title={commandIssueTitle(issue)}>{commandIssueDisplayText(issue)}</div>
                <p className="mt-1 text-xs text-slate-500">{issue.reason}</p>
              </div>
              <div className="issue-row-badges">
                <Badge label={readableIssueLabel(issue.category)} />
                <Badge label={readableIssueLabel(issue.severity)} />
                <Badge label={`${issue.impact} impact`} />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="detail-muted">No command evidence was available in this local session log.</p>
      )}
      <p className="command-review-note">
        This is a triage signal, not a verdict. If the evidence is a search miss or unrelated output text, treat it as harmless.
      </p>
    </div>
  );
}

function AgentFrictionActionPanel({
  topRepo,
  topSession,
  reviewCost,
  classifiedCount,
  totalCount,
  onOpenRepo,
  onOpenSession,
}: {
  topRepo: AgentFrictionRepo | undefined;
  topSession: Session | undefined;
  reviewCost: ReturnType<typeof sessionCostTotal>;
  classifiedCount: number;
  totalCount: number;
  onOpenRepo: (repoId: string) => void;
  onOpenSession: (sessionId: string, initialTab?: SessionDetailTab) => void;
}) {
  const topIssue = topSession ? primaryCommandIssue(topSession) : undefined;
  const hasReview = Boolean(topRepo || topSession);
  const failureLabel = failureTypeLabel(topRepo?.topFailureType ?? topIssue?.category);
  return (
    <div className={`friction-action-panel ${hasReview ? "friction-action-attention" : classifiedCount ? "friction-action-good" : "friction-action-neutral"}`}>
      <div className="friction-action-copy">
        <div className="friction-action-eyebrow">{hasReview ? "Start with this repo" : classifiedCount ? `Classified ${classifiedCount.toLocaleString()} of ${totalCount.toLocaleString()} sessions` : "Not classified"}</div>
        <h2>
          {topRepo
            ? `Possible ${failureLabel} failures in ${topRepo.repoName}`
            : topSession
              ? `Possible ${failureLabel} failure in ${topSession.repoName}`
            : classifiedCount ? "No failures detected in classified sessions" : "No sessions here support shell classification"}
        </h2>
        <p>
          {hasReview
            ? `${count(topRepo?.importantFailures ?? importantCommandFailures(topSession!), "flagged command")} across ${count(topRepo?.sessionsNeedingReview ?? 1, "session")}. API-equivalent cost in sessions to review: ${costLabel(reviewCost)}.`
            : classifiedCount < totalCount
              ? `${count(totalCount - classifiedCount, "session")} from other clients ${totalCount - classifiedCount === 1 ? "is" : "are"} not checked here. Only recognised Codex shell exits are classified; Efficiency reports supported transcript errors and Data quality covers parsing.`
              : "Some harmless non-zero exits may still exist. Efficiency reports supported transcript errors separately and Data quality covers parsing."}
        </p>
        {topIssue ? <p className="friction-action-command" title={commandIssueTitle(topIssue)}>{commandIssueDisplayText(topIssue)}</p> : null}
      </div>
      {hasReview ? (
        <div className="friction-action-buttons">
          {topRepo ? <button className="button" type="button" onClick={() => onOpenRepo(topRepo.repoRoot)}>Open repo</button> : null}
          {topSession ? <button className="button active-button" type="button" onClick={() => onOpenSession(topSession.id, "files")}>Open evidence</button> : null}
        </div>
      ) : null}
    </div>
  );
}

function CommandSignalCell({ session }: { session: Session }) {
  const issue = primaryCommandIssue(session);
  if (!issue) {
    return <span className="text-xs text-slate-500">Review command evidence</span>;
  }
  return (
    <div className="command-signal-cell">
      <div className="command-signal-command" title={commandIssueTitle(issue)}>{commandIssueDisplayText(issue)}</div>
      <p>{issue.reason}</p>
    </div>
  );
}

function AgentFrictionPage({ data, onOpenRepo, onOpenSession, displaySettings, setDisplaySettings }: { data: ApiData; onOpenRepo: (repoId: string) => void; onOpenSession: (sessionId: string, initialTab?: SessionDetailTab) => void; displaySettings: DisplaySettings; setDisplaySettings: (settings: Partial<DisplaySettings>) => void }) {
  const reviewSessions = data.sessions.filter(sessionNeedsCommandReview);
  const sortedReviewSessions = sortCommandReviewSessions(reviewSessions);
  const harmlessSessions = data.sessions.filter((session) => importantCommandFailures(session) === 0 && ((session.harmlessNonZeroEvents ?? 0) > 0 || (session.exploratoryMisses ?? 0) > 0));
  const affectedRepos = agentFrictionRepos(data.sessions);
  const repoPager = usePagination(affectedRepos, displaySettings.tablePageSize);
  const reviewPager = usePagination(sortedReviewSessions, displaySettings.tablePageSize);
  const harmlessPager = usePagination(harmlessSessions, displaySettings.tablePageSize);
  const topRepo = affectedRepos[0];
  const topReviewRepo = affectedRepos.find((repo) => repo.importantFailures > 0 || repo.repeatedFailureClusters > 0 || repo.sessionsNeedingReview > 0);
  const topReviewSession = topReviewRepo ? sortedReviewSessions.find((session) => session.repoRoot === topReviewRepo.repoRoot) ?? sortedReviewSessions[0] : sortedReviewSessions[0];
  const reviewCost = sessionCostTotal(reviewSessions);
  const recommendationCost = topReviewRepo ? repoReviewCost(data.sessions, topReviewRepo.repoRoot) : sessionCostTotal(topReviewSession ? [topReviewSession] : []);
  const classifiedCount = data.sessions.filter((session) => session.sourceClient === "codex").length;
  return (
    <section className="mt-4 space-y-4">
      <p className="scope-note">Shell classification covers {count(classifiedCount,"Codex session")} of {data.sessions.length.toLocaleString()} matched sessions. Other clients are unclassified here.</p>
      <AgentFrictionActionPanel topRepo={topReviewRepo} topSession={topReviewSession} reviewCost={recommendationCost} classifiedCount={classifiedCount} totalCount={data.sessions.length} onOpenRepo={onOpenRepo} onOpenSession={onOpenSession} />
      <div className="page-summary-panel">
        <MiniStat label="Possible failed commands" value={<CountValue value={data.summary.importantCommandFailures} noun="command" />} />
        <MiniStat label="Repeated failure clusters" value={<CountValue value={data.summary.repeatedFailureClusters} noun="cluster" />} />
        <MiniStat label="Harmless non-zero exits" value={<CountValue value={data.summary.harmlessNonZeroEvents + data.summary.exploratoryMisses} noun="event" />} />
        <MiniStat label="Sessions with command issues" value={<CountValue value={reviewSessions.length} noun="session" />} />
        <MiniStat label="Cost under review, current selection" value={reviewSessions.length ? <CostValue value={reviewCost.estimatedCostUsd} breakdown={reviewCost} /> : "—"} />
        <MiniStat label="Top affected repo / folder" value={topRepo ? topRepo.repoName : "None"} />
      </div>
      <p className="text-xs text-slate-500">Total non-zero command events: {count(data.summary.nonZeroCommandEvents, "event")}.</p>

      <details className="panel command-health-note">
        <summary className="advanced-summary">
          <span className="inline-flex items-center gap-2">
            <TriangleAlert className="h-4 w-4 text-amber" aria-hidden />
            How possible failed commands are classified
          </span>
        </summary>
        <div className="command-health-note-body">
          <p>
            Many shell commands return a non-zero exit during normal exploration. RepoSpend separates blocking failures from harmless non-zero exits and focuses on repeated, blocking, or token-expensive command failures.
          </p>
          <p>
            Search misses, optional file probes, and Git diff checks are treated as low severity unless other evidence suggests they blocked progress. Builds, tests, installs, permissions, auth, database, deploy, and repeated failures are treated as important signals.
          </p>
        </div>
      </details>

      {affectedRepos.length > 0 && (
      <div className="panel overflow-hidden">
        <div className="panel-heading">
          <div>
            <h2>Command signals by repo / folder</h2>
            <p className="text-sm text-slate-600">Repos or folders where possible failed commands, harmless exits, or repeated clusters appear in the current filtered view.</p>
          </div>
          <div className="panel-actions">
            <LimitSelect label="Rows" value={displaySettings.tablePageSize} options={pageSizeOptions} onChange={(value) => setDisplaySettings({ tablePageSize: value })} />
          </div>
        </div>
          <div className="table-wrap">
            <table className="command-health-table">
              <thead>
                <tr>
                  <th>Repo / folder</th>
                  <th>Possible failed commands</th>
                  <th>Harmless non-zero exits</th>
                  <th>Repeated clusters</th>
                  <th>Sessions with command issues</th>
                  <th>Start here</th>
                  <th>Impact</th>
                  <th>API-equivalent cost</th>
                </tr>
              </thead>
              <tbody>
                {repoPager.items.map((repo) => (
                  <tr className="clickable-row" key={repo.repoRoot} onClick={() => onOpenRepo(repo.repoRoot)}>
                    <td className="font-medium"><button className="row-link-button" type="button"><RepoLabel name={repo.repoName} verified={false} /></button></td>
                    <td><CountValue value={repo.importantFailures} noun="issue" showUnit={false} /></td>
                    <td><CountValue value={repo.harmlessNonZeroEvents} noun="event" showUnit={false} /></td>
                    <td><CountValue value={repo.repeatedFailureClusters} noun="cluster" showUnit={false} /></td>
                    <td><CountValue value={repo.sessionsNeedingReview} noun="session" showUnit={false} /></td>
                    <td>
                      <div className="friction-inspect-cell">
                        <span>{failureTypeLabel(repo.topFailureType)}</span>
                        <small>{repo.sessionsNeedingReview > 0 ? `Review ${count(repo.sessionsNeedingReview, "session")}` : "Mostly harmless exits"}</small>
                      </div>
                    </td>
                    <td><Badge label={issueImpactLabel(repo.impact)} /></td>
                    <td><CostValue value={repo.estimatedCostUsd} breakdown={repo} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <PaginationControls page={repoPager.page} pageCount={repoPager.pageCount} total={affectedRepos.length} pageSize={displaySettings.tablePageSize} onPageChange={repoPager.setPage} />
          </div>
      </div>
      )}

      {reviewSessions.length>0 && (
      <div className="panel overflow-hidden">
        <div className="panel-heading">
          <div>
            <h2>Sessions to Review</h2>
            <p className="text-sm text-slate-600">Sessions with possible failed commands, repeated clusters, high non-zero rates, or command signals in high-token work.</p>
          </div>
        </div>
          <div className="table-wrap">
            <table className="sessions-table">
              <thead>
                <tr>
                  <th>Session</th>
                  <th>Repo / folder</th>
                  <th>Flagged command evidence</th>
                  <th>Outcome</th>
                  <th>Possible failed commands</th>
                  <th>Harmless exits</th>
                  <th>Top failure type</th>
                  <th>Impact</th>
                  <th>Total tokens</th>
                  <th>Files edited</th>
                </tr>
              </thead>
              <tbody>
                {reviewPager.items.map((session) => (
                  <tr className="clickable-row" key={session.id} onClick={() => onOpenSession(session.id, "files")}>
                    <td className="max-w-80 font-medium"><button type="button" className="row-link-button" title={sessionDisplayTitle(session)}>{sessionDisplayTitle(session)}</button></td>
                    <td><RepoLabel name={session.repoName} verified={sessionIsRepoVerified(session)} /></td>
                    <td><CommandSignalCell session={session} /></td>
                    <td><OutcomeBadge outcome={session.sessionOutcome} /></td>
                    <td><CountValue value={importantCommandFailures(session)} noun="issue" showUnit={false} /></td>
                    <td><CountValue value={(session.harmlessNonZeroEvents ?? 0) + (session.exploratoryMisses ?? 0)} noun="event" showUnit={false} /></td>
                    <td>{failureTypeLabel(session.topFailureType)}</td>
                    <td><Badge label={issueImpactLabel(session.commandIssueImpact)} /></td>
                    <td><TokenValue value={session.totalTokens} showUnit={false} /></td>
                    <td><CountValue value={session.fileEditCount ?? 0} noun="edit" showUnit={false} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <PaginationControls page={reviewPager.page} pageCount={reviewPager.pageCount} total={reviewSessions.length} pageSize={displaySettings.tablePageSize} onPageChange={reviewPager.setPage} />
          </div>
      </div>

      )}
      <details className="panel overflow-hidden">
        <summary className="advanced-summary">Harmless / ignored non-zero events</summary>
        {harmlessSessions.length ? (
          <div className="table-wrap">
            <table className="compact-table">
              <thead>
                <tr>
                  <th>Session</th>
                  <th>Repo / folder</th>
                  <th>Harmless exits</th>
                  <th>Exploratory misses</th>
                  <th>Total non-zero</th>
                </tr>
              </thead>
              <tbody>
                {harmlessPager.items.map((session) => (
                  <tr className="clickable-row" key={session.id} onClick={() => onOpenSession(session.id)}>
                    <td className="max-w-96 font-medium"><button type="button" className="row-link-button" title={sessionDisplayTitle(session)}>{sessionDisplayTitle(session)}</button></td>
                    <td>{session.repoName}</td>
                    <td><CountValue value={session.harmlessNonZeroEvents ?? 0} noun="event" showUnit={false} /></td>
                    <td><CountValue value={session.exploratoryMisses ?? 0} noun="miss" showUnit={false} /></td>
                    <td><CountValue value={session.nonZeroCommandEvents ?? 0} noun="event" showUnit={false} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <PaginationControls page={harmlessPager.page} pageCount={harmlessPager.pageCount} total={harmlessSessions.length} pageSize={displaySettings.tablePageSize} onPageChange={harmlessPager.setPage} />
          </div>
        ) : <p className="p-4 text-sm text-slate-600">No harmless non-zero events were detected in this filtered view.</p>}
      </details>
    </section>
  );
}

function SessionEvidence({ ids, sessions, onOpen, onList }: {
  ids: string[]; sessions: Session[]; onOpen: (id: string) => void; onList: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  const matches = React.useMemo(() => {
    if (!open) return [];
    const wanted = new Set(ids);
    const unique = new Map<string, Session | null>();
    for (const session of sessions) {
      if (wanted.has(session.id)) unique.set(session.id, unique.has(session.id) ? null : session);
    }
    return [...unique.values()].sort((a,b) => (b?.totalTokens ?? 0) - (a?.totalTokens ?? 0));
  }, [open, ids, sessions]);
  const pager = usePagination(matches, 10);
  return <details className="mt-2 text-sm" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Review affected sessions</summary>
    {open && <>
      <div className="review-evidence">
        {pager.items.map((item,i) => item ?
          <button className="text-button" key={item.id} onClick={()=>onOpen(item.id)}>{item.repoName} · {formatDateTime(item.startedAt)} · {tokens(item.totalTokens)}</button> :
          <button className="text-button" key={i} onClick={onList}>Ambiguous session ID · review the session list</button>)}
      </div>
      {pager.pageCount > 1 && <div className="review-controls mt-2">
        <button className="text-button" disabled={pager.page===1} onClick={()=>pager.setPage(pager.page-1)}>Previous</button>
        <span>{pager.page} / {pager.pageCount}</span>
        <button className="text-button" disabled={pager.page===pager.pageCount} onClick={()=>pager.setPage(pager.page+1)}>Next</button>
      </div>}
    </>}
  </details>;
}

function WasteSignalsSection({ data, onOpenSessions, onOpenSession }: { onOpenSession: (id:string, tab: SessionDetailTab)=>void; data: ApiData; onOpenSessions: () => void }) {
  const signals = data.health.wasteSignals;
  const steps: Record<string,string> = {
    "high-token-no-edit": "Check whether the goal was research or review before assuming wasted work.",
    "high-token-low-output": "Inspect input and cache reads before trimming context.",
    "command-issue-sessions": "Check the first failure and whether the next attempt recovered.",
    "unknown-repos": "Verify the working folder and Git root.",
    "unknown-surfaces": "Check source metadata before comparing apps.",
    "repeated-errors": "Open Files & Commands to inspect failures and retries.",
  };
  return (
    <section className="panel overflow-hidden">
      <div className="panel-heading">
        <div>
          <h2>Needs Attention</h2>
          <p className="text-sm text-slate-600">Waste and friction signals that may be worth reviewing before broad conclusions.</p>
        </div>
        <button className="button" type="button" onClick={onOpenSessions}>Open Sessions</button>
      </div>
      <div className="waste-grid p-4">
        {signals.length ? signals.map((signal) => (
            <div className="waste-card" key={signal.title}>
            <div className="text-xs uppercase text-slate-500">{polishCostLanguage(signal.title)}</div>
            <div className="mt-1 text-lg font-semibold">{signal.value}</div>
            <p className="mt-1 text-sm text-slate-600">{polishCostLanguage(signal.detail)} {steps[signal.id]}</p>
            <SessionEvidence ids={signal.affectedSessionIds} sessions={data.sessions}
              onOpen={id=>onOpenSession(id, signal.id === "repeated-errors" || signal.id === "command-issue-sessions" ? "files" : "overview")}
              onList={onOpenSessions} />
          </div>
        )) : (
          <div className="waste-card waste-good">
            <div className="text-xs uppercase text-slate-500">Waste signals</div>
            <div className="mt-1 text-lg font-semibold">Clear</div>
            <p className="mt-1 text-sm text-slate-600">No obvious waste signals detected in this period.</p>
          </div>
        )}
      </div>
    </section>
  );
}

function InsightsPage({ data, onNavigate, onReviewUnpricedSessions, onOpenSessionsWithSearch }: { data: ApiData; onNavigate: (view: ViewKey) => void; onReviewUnpricedSessions: () => void; onOpenSessionsWithSearch: (search: string) => void }) {
  const insights = data.health.signals;
  const good = insights.filter((item) => item.tone === "good");
  const attention = insights.filter((item) => item.tone === "attention").sort((a,b)=>Number(insightSeverity(b)==="Critical")-Number(insightSeverity(a)==="Critical"));
  const handleAction = (item: InsightItem) => {
    if (item.id === "unknown-cost") {
      onReviewUnpricedSessions();
      return;
    }
    const search = item.id === "parse-failures" ? "parsed partially" : item.id === "unverified-repos" ? "repo unverified" : undefined;
    if (search) {
      onOpenSessionsWithSearch(search);
      return;
    }
    if (item.actionTarget) onNavigate(item.actionTarget);
  };
  return (
    <section className="mt-4 space-y-4">
      <div className="page-summary-panel">
        <MiniStat label="Healthy checks" value={<CountValue value={data.health.healthyCount} noun="check" />} />
        <MiniStat label="Needs attention" value={<CountValue value={data.health.attentionCount} noun="item" />} />
        <MiniStat label="Critical issues" value={<CountValue value={data.health.criticalCount} noun="issue" />} />
        <MiniStat label="Sessions affected" value={<CountValue value={data.health.affectedSessionCount} noun="session" />} />
      </div>
      <div className="panel overflow-hidden">
        <div className="panel-heading">
          <div>
            <h2>Usage Health</h2>
            <p className="text-sm text-slate-600">{demoNow ? "Sample snapshot" : "Last scan"} {formatDateTime(data.scan.lastScannedAt)} · {data.scan.parseFailureCount} parse failures across the scan.</p>
          </div>
          <span className="hidden text-xs text-slate-500 sm:inline">Based on the current dashboard filters</span>
        </div>
        <div className="insights-grid p-4">
          <InsightColumn title="Needs attention" empty="No major issues detected in this filtered view." items={attention} onAction={handleAction} />
          <InsightColumn title="Already healthy" empty="No healthy signals yet. Load usage or widen the filters." items={good} onAction={handleAction} />
        </div>
      </div>
    </section>
  );
}

function InsightColumn({ title, empty, items, onAction }: { title: string; empty: string; items: InsightItem[]; onAction: (item: InsightItem) => void }) {
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      {items.length ? (
        <div className="space-y-2">
          {items.map((item) => (
            <div className={`insight-card ${item.tone === "good" ? "insight-good" : "insight-attention"}`} key={item.title}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`severity-pill severity-${insightSeverity(item).toLowerCase()}`}>{insightSeverity(item)}</span>
                    <div className="font-semibold">{polishCostLanguage(item.title)}</div>
                  </div>
                  <p className="mt-1 text-sm text-slate-600">{polishCostLanguage(item.detail)}</p>
                </div>
                {item.metric ? <span className="insight-metric">{item.metric}</span> : null}
              </div>
              {item.action ? <p className="mt-2 text-xs font-semibold text-slate-700">{polishCostLanguage(item.action)}</p> : null}
              {item.actionTarget ? (
                <button className="text-button mt-2" type="button" onClick={() => onAction(item)}>
                  {item.actionLabel ?? "Open"}
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm text-slate-600">{empty}</p>
      )}
    </div>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="panel error-state mt-4" role="alert">
      <TriangleAlert className="mt-0.5 h-5 w-5" aria-hidden />
      <div>
        <strong>Unable to load RepoSpend data.</strong>
        <p>{message}</p>
        <button className="button mt-3" type="button" onClick={onRetry}>
          <RefreshCw className="h-4 w-4" aria-hidden />
          Retry scan
        </button>
      </div>
    </div>
  );
}

function ResultsSummary({ shown, total, itemLabel }: { shown: number; total: number; itemLabel: string }) {
  const filtered = shown !== total;
  return (
    <div className="results-summary" aria-live="polite">
      <strong>{compactNumber(shown)}</strong>
      <span>{filtered ? `of ${compactNumber(total)} ${total === 1 ? itemLabel.replace(/s\b/g, "") : itemLabel}` : shown === 1 ? itemLabel.replace(/s\b/g, "") : itemLabel}</span>
    </div>
  );
}

function EmptyPanel({ title, text }: { title: string; text: string }) {
  return (
    <div className="empty-panel">
      <div className="font-semibold">{title}</div>
      <p className="mt-1 text-sm text-slate-600">{text}</p>
    </div>
  );
}

function hasNonDateFilters(filters: Filters): boolean {
  return filters.source.length > 0 || filters.sourceApp.length > 0 || filters.repo.length > 0 || filters.model.length > 0;
}

function viewShowsFiltersBar(view: ViewKey): boolean {
  return view === "repoDetail" || view === "agents" || view === "dashboard" || view === "sessions" || view === "repos" || view === "models" || view === "efficiency" || view === "rtk" || view === "costLab" || view === "commands" || view === "insights";
}

function compactHiddenFilterNotice(filters: Filters, rangePreset: RangePreset): string | null {
  const nonDateCount = filters.source.length + filters.sourceApp.length + filters.repo.length + filters.model.length;
  const hasCustomDate = rangePreset !== "last7" && rangePreset !== "all";
  if (!nonDateCount && !hasCustomDate) return null;
  const dateLabel = rangePreset === "custom"
    ? `${dateInputValue(filters.from) || "Any start"} to ${dateInputValue(filters.to) || "now"}`
    : rangeOptions.find((option) => option.value === rangePreset)?.label ?? "Custom dates";
  const filterLabel = nonDateCount ? `${nonDateCount} filter${nonDateCount === 1 ? "" : "s"}` : "No extra filters";
  return `Filtered view · ${dateLabel} · ${filterLabel}`;
}

function ChartPanel({ title, children, className = "", actions }: { title: string; children: React.ReactNode; className?: string; actions?: React.ReactNode }) {
  return (
    <div className={`panel chart-panel overflow-hidden ${className}`}>
      <div className="panel-heading">
        <h2>{title}</h2>
        {actions ? <div className="panel-actions chart-panel-actions">{actions}</div> : null}
      </div>
      <div className="chart-panel-body p-3">{children}</div>
    </div>
  );
}

function stableEntityColor(value: string): string {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return colors[hash % colors.length] ?? "#2dd4bf";
}

function FilterDropdown({
  icon,
  iconKind,
  label,
  values,
  onChange,
  options,
  collapsedLimit = 5,
  align = "start",
}: {
  icon: React.ReactElement;
  iconKind: PickerIcon;
  label: string;
  values: string[];
  onChange: (value: string) => void;
  options: PickerOption[];
  collapsedLimit?: number;
  align?: "start" | "end";
}) {
  const id = React.useId();
  const ref = React.useRef<HTMLDetailsElement | null>(null);
  const [open, setOpen] = React.useState(false);
  const summary = filterDropdownSummary(values, options);

  React.useEffect(() => {
    if (!open) return undefined;
    const closeOnPointerDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const closeForPeer = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== id) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOnPointerDown);
    document.addEventListener("keydown", closeOnEscape);
    window.addEventListener("repospend:filter-dropdown-open", closeForPeer);
    return () => {
      document.removeEventListener("pointerdown", closeOnPointerDown);
      document.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("repospend:filter-dropdown-open", closeForPeer);
    };
  }, [id, open]);

  return (
    <details
      className={`filter-dropdown filter-dropdown-align-${align}`}
      onToggle={(event) => {
        const nextOpen = event.currentTarget.open;
        setOpen(nextOpen);
        if (nextOpen) window.dispatchEvent(new CustomEvent("repospend:filter-dropdown-open", { detail: id }));
      }}
      open={open}
      ref={ref}
    >
      <summary onClick={(event) => {
        event.preventDefault();
        setOpen((current) => {
          const nextOpen = !current;
          if (nextOpen) window.dispatchEvent(new CustomEvent("repospend:filter-dropdown-open", { detail: id }));
          return nextOpen;
        });
      }}>
        <span className="filter-dropdown-label">
          {React.cloneElement(icon, { className: "h-4 w-4", "aria-hidden": true })}
          {label}
        </span>
        <span className={`filter-dropdown-value ${values.length ? "active" : ""}`}>{summary}</span>
      </summary>
      <div className="filter-dropdown-body">
        <FilterPillPicker icon={icon} iconKind={iconKind} label={label} values={values} onChange={onChange} options={options} collapsedLimit={collapsedLimit} />
      </div>
    </details>
  );
}

function filterDropdownSummary(values: string[], options: PickerOption[]): string {
  if (!values.length) return "All";
  const labels = values.map((value) => options.find((option) => option.value === value)?.label ?? value);
  if (labels.length === 1) return labels[0]!;
  return `${labels[0]} +${labels.length - 1}`;
}

function FilterPillPicker({
  icon,
  iconKind,
  label,
  values,
  onChange,
  options,
  collapsedLimit = 5,
}: {
  icon: React.ReactElement;
  iconKind: PickerIcon;
  label: string;
  values: string[];
  onChange: (value: string) => void;
  options: PickerOption[];
  collapsedLimit?: number;
}) {
  const [visibleLimit, setVisibleLimit] = React.useState(collapsedLimit);
  const [search, setSearch] = React.useState("");
  const normalizedSearch = search.trim().toLowerCase();
  const selectedOptions = options.filter((option) => values.includes(option.value));
  const remainingOptions = options.filter((option) => !values.includes(option.value));
  const matchingSelected = selectedOptions;
  const matchingRemaining = normalizedSearch
    ? remainingOptions.filter((option) => option.label.toLowerCase().includes(normalizedSearch) || option.value.toLowerCase().includes(normalizedSearch))
    : remainingOptions;
  const visibleRemaining = matchingRemaining.slice(0, visibleLimit);
  const visibleOptions = uniquePickerOptions([...matchingSelected, ...visibleRemaining]);
  const hiddenCount = Math.max(matchingRemaining.length - visibleRemaining.length, 0);
  const increment = Math.min(5, hiddenCount);

  React.useEffect(() => {
    setVisibleLimit(collapsedLimit);
  }, [collapsedLimit, normalizedSearch, options.length]);

  return (
    <div className="field app-picker-field">
      <span>{React.cloneElement(icon, { className: "h-4 w-4" })}{label}</span>
      <label className="filter-search-field">
        <Search className="h-3.5 w-3.5" aria-hidden />
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${label.toLowerCase()}...`} />
      </label>
      <div className="app-picker" role="group" aria-label={`${label} filter`}>
        <button
          className={`app-pill ${values.length === 0 ? "active" : ""}`}
          onClick={() => onChange("")}
          type="button"
          aria-pressed={values.length === 0}
          title={`Show all ${label.toLowerCase()} values`}
        >
          <PickerIconView kind={iconKind} label="All" />
          <span>All</span>
        </button>
        {visibleOptions.map((option) => {
          const active = values.includes(option.value);
          return (
            <button
              className={`app-pill ${active ? "active" : ""}`}
              key={option.value}
              onClick={() => onChange(option.value)}
              type="button"
              aria-pressed={active}
              title={option.usage === undefined ? (active ? `Remove ${option.label}` : `Add ${option.label}`) : `${option.label}: ${tokensExact(option.usage)} in this option set`}
            >
              <PickerIconView kind={option.icon ?? iconKind} label={option.label} verified={option.verified === true} />
              <span>{option.label}</span>
            </button>
          );
        })}
        {hiddenCount > 0 ? (
          <button className="app-pill more-pill" type="button" onClick={() => setVisibleLimit((current) => current + 5)}>
            <span>+{increment} more</span>
          </button>
        ) : visibleLimit > collapsedLimit && matchingRemaining.length > collapsedLimit ? (
          <button className="app-pill more-pill" type="button" onClick={() => setVisibleLimit(collapsedLimit)}>
            <span>Show less</span>
          </button>
        ) : normalizedSearch && visibleOptions.length === 0 ? (
          <span className="filter-empty">No matches</span>
        ) : null}
      </div>
    </div>
  );
}

function ActiveFiltersSummary({
  filters,
  rangePreset,
  sources,
  sourceApps,
  repos,
  models,
  onClearValue,
  onResetDate,
  onResetAll,
}: {
  filters: Filters;
  rangePreset: RangePreset;
  sources: PickerOption[];
  sourceApps: PickerOption[];
  repos: PickerOption[];
  models: PickerOption[];
  onClearValue: (key: "source" | "sourceApp" | "repo" | "model", value: string) => void;
  onResetDate: () => void;
  onResetAll: () => void;
}) {
  const chips: Array<{ key: "source" | "sourceApp" | "repo" | "model"; label: string; value: string; displayValue: string }> = [];
  filters.source.forEach((value) => chips.push({ key: "source", label: "AI provider", value, displayValue: sources.find((source) => source.value === value)?.label ?? value }));
  filters.sourceApp.forEach((value) => chips.push({ key: "sourceApp", label: "App / surface", value, displayValue: sourceApps.find((app) => app.value === value)?.label ?? value }));
  filters.repo.forEach((value) => chips.push({ key: "repo", label: "Repo / folder", value, displayValue: repos.find((repo) => repo.value === value)?.label ?? value }));
  filters.model.forEach((value) => chips.push({ key: "model", label: "Model", value, displayValue: models.find((model) => model.value === value)?.label ?? value }));
  const hasCustomDate = rangePreset !== "last7";
  const hasAnyFilter = chips.length > 0 || hasCustomDate;
  return (
    <div className="active-filters">
      <span className="active-filter-label">Active filters</span>
      <button className={`active-filter-chip ${!hasAnyFilter ? "muted" : ""}`} type="button" onClick={hasCustomDate ? onResetDate : undefined}>
        Date: {rangeOptions.find((option) => option.value === rangePreset)?.label ?? "Custom"}
        {hasCustomDate ? <span aria-hidden>×</span> : null}
      </button>
      {chips.map((chip) => (
        <button className="active-filter-chip" key={`${chip.key}-${chip.value}`} type="button" onClick={() => onClearValue(chip.key, chip.value)}>
          {chip.label}: {chip.displayValue}
          <span aria-hidden>×</span>
        </button>
      ))}
      {chips.length === 0 && !hasCustomDate ? <span className="active-filter-empty">All providers, apps, repos, and models</span> : null}
      {hasAnyFilter ? <button className="text-button active-filter-reset" type="button" onClick={onResetAll}>Reset filters</button> : null}
    </div>
  );
}

function Select({ icon, label, value, onChange, options }: { icon: React.ReactElement; label: string; value: string; onChange: (value: string) => void; options: Array<{ value: string; label: string }> }) {
  return (
    <label className="field">
      <span>{React.cloneElement(icon, { className: "h-4 w-4" })}{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {value === "" && !options.some((option) => option.value === "") ? <option value="">All</option> : null}
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    </label>
  );
}

function DateRangePicker({ value, onChange }: { value: RangePreset; onChange: (value: RangePreset) => void }) {
  const quickRanges: Array<{ value: RangePreset; label: string }> = [
    { value: "last24", label: "24h" },
    { value: "last7", label: "7d" },
    { value: "last30", label: "30d" },
    { value: "all", label: "All" },
  ];
  return (
    <div className="field date-range-picker">
      <span><Filter className="h-4 w-4" aria-hidden />Date range</span>
      <div className="date-range-select-row">
        <select value={value} onChange={(event) => onChange(event.target.value as RangePreset)} aria-label="Date range">
          {rangeOptions.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      </div>
      <div className="date-range-shortcuts" aria-label="Quick date ranges">
        {quickRanges.map((option) => (
          <button className={value === option.value ? "active" : ""} key={option.value} type="button" onClick={() => onChange(option.value)}>
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function LimitSelect({ label, value, options, onChange }: { label: string; value: number; options: number[]; onChange: (value: number) => void }) {
  return (
    <label className="limit-select">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(Number(event.target.value))}>
        {options.map((option) => (
          <option key={option} value={option}>{option}</option>
        ))}
      </select>
    </label>
  );
}

function PaginationControls({
  page,
  pageCount,
  total,
  pageSize,
  onPageChange,
  pageSizeOptions: sizeOptions,
  onPageSizeChange,
}: {
  page: number;
  pageCount: number;
  total: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  pageSizeOptions?: number[];
  onPageSizeChange?: (pageSize: number) => void;
}) {
  if (total <= pageSize && !onPageSizeChange) return null;
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);
  return (
    <div className="pagination-controls">
      <span>Showing {start}-{end} of {total}</span>
      <div className="pagination-buttons">
        <button className="button" type="button" disabled={page <= 1} onClick={() => onPageChange(1)}>First</button>
        <button className="button" type="button" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>Prev</button>
        <span>Page {page} / {pageCount}</span>
        <button className="button" type="button" disabled={page >= pageCount} onClick={() => onPageChange(page + 1)}>Next</button>
        <button className="button" type="button" disabled={page >= pageCount} onClick={() => onPageChange(pageCount)}>Last</button>
        {onPageSizeChange && sizeOptions ? (
          <label className="pagination-size">
            <span>Rows</span>
            <select value={pageSize} onChange={(event) => onPageSizeChange(Number(event.target.value))}>
              {sizeOptions.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
    </div>
  );
}

function AppLabel({ app, surface }: { app?: string; surface?: Session["detectedSurface"] }) {
  const label = app || surfaceLabel(surface);
  const surfaceText = surfaceLabel(surface);
  const title = app && surfaceText !== "Unknown" && app !== surfaceText
    ? `App: ${app}. Surface: ${surfaceText}.`
    : `App: ${label}.`;
  return (
    <span className="app-label" title={title}>
      <SurfaceIcon app={label} surface={surface} />
      <span>{label}</span>
    </span>
  );
}

function SourceBadge({ source, label }: { source: Session["sourceClient"]; label?: string }) {
  const display = label ?? sourceLabel(source);
  return (
    <span className="source-badge" title={`AI provider: ${display}`}>
      <ProviderIcon provider={source} label={display} />
      <span>{display}</span>
    </span>
  );
}

function ModelLabel({ model }: { model?: string | undefined }) {
  const label = model ?? "Unknown";
  return (
    <span className="inline-flex items-center gap-1">
      <ModelIcon model={model} />
      <span>{label}</span>
    </span>
  );
}

function sessionDisplayModel(session: Session): string | undefined {
  if (!session.model && session.warnings.includes("claude_synthetic_zero_usage")) return "Claude synthetic / no usage";
  if (isLocalCommandSession(session)) return "Local commands only";
  return sessionModelSummary(session).model;
}

/** Mixed sessions lead with the model that used the most tokens and say how many others joined. */
function SessionModelLabel({ session }: { session: Session }) {
  const summary = sessionModelSummary(session);
  return (
    <span className="inline-flex items-center gap-1" title={summary.mixed ? `Mixed models by token share: ${summary.mixed}` : undefined}>
      <ModelLabel model={sessionDisplayModel(session)} />
      {summary.others ? <small className="model-extra">+{summary.others} more</small> : null}
    </span>
  );
}

function sessionIsRepoVerified(session: Session): boolean {
  return !session.warnings.includes("repo_unverified_no_git_root");
}

function RepoLabel({ name, verified, truncate = false }: { name: string; verified: boolean; truncate?: boolean }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1" title={truncate ? name : undefined}>
      {verified ? <GitBranch className="h-3.5 w-3.5 shrink-0" aria-hidden /> : <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden />}
      {truncate ? <span className="min-w-0 truncate">{name}</span> : name}
    </span>
  );
}

function PickerIconView({ kind, label, verified }: { kind: PickerIcon; label: string; verified?: boolean }) {
  if (label === "All") return <AllPickerIcon kind={kind} />;
  if (kind === "source") return <ProviderIcon label={label} />;
  if (kind === "app") return <SurfaceIcon app={label} />;
  if (kind === "repo") return verified ? <GitBranch className="h-4 w-4" aria-hidden /> : <FolderOpen className="h-4 w-4" aria-hidden />;
  return <ModelIcon model={label} />;
}

function AllPickerIcon({ kind }: { kind: PickerIcon }) {
  if (kind === "source") return <Bot className="h-4 w-4" aria-hidden />;
  if (kind === "app") return <LayoutPanelTop className="h-4 w-4" aria-hidden />;
  if (kind === "repo") return <FolderGit2 className="h-4 w-4" aria-hidden />;
  return <BrainCircuit className="h-4 w-4" aria-hidden />;
}

function ProviderIcon({ provider, label }: { provider?: Session["sourceClient"]; label?: string }) {
  const kind = (label || provider || "").toLowerCase();
  if (provider === "codex" || kind.includes("codex") || kind.includes("openai")) return <CodexIcon />;
  if (provider === "claude" || kind.includes("claude") || kind.includes("anthropic")) return <ClaudeIcon />;
  if (provider === "copilot" || kind.includes("copilot") || kind.includes("github")) return <Github className="h-4 w-4" aria-hidden />;
  if (provider === "cursor" || kind.includes("cursor")) return <Code2 className="h-4 w-4" aria-hidden />;
  if (provider === "antigravity" || kind.includes("antigravity")) return <Rocket className="h-4 w-4" aria-hidden />;
  if (provider === "gemini-cli" || kind.includes("gemini")) return <Sparkles className="h-4 w-4" aria-hidden />;
  if (provider === "opencode" || kind.includes("opencode")) return <Code2 className="h-4 w-4" aria-hidden />;
  return <Bot className="h-4 w-4" aria-hidden />;
}

function SurfaceIcon({ app, surface }: { app?: string; surface?: Session["detectedSurface"] }) {
  const kind = (app || surface || "").toLowerCase();
  if (kind.includes("codex on vs code") || kind.includes("codex on vscode")) return <CompositeAppIcon source="codex" surface="vscode" />;
  if (kind.includes("codex on terminal") || kind.includes("codex on cli")) return <CompositeAppIcon source="codex" surface="terminal" />;
  if (kind.includes("claude code on vs code") || kind.includes("claude code on vscode")) return <CompositeAppIcon source="claude" surface="vscode" />;
  if (kind.includes("claude code on terminal") || kind.includes("claude code on cli")) return <CompositeAppIcon source="claude" surface="terminal" />;
  if (kind.includes("github copilot on vs code") || kind.includes("github copilot on vscode") || kind.includes("copilot on vs code") || kind.includes("copilot on vscode")) return <CompositeAppIcon source="copilot" surface="vscode" />;
  if (kind.includes("github copilot cli") || kind.includes("copilot cli") || kind.includes("copilot on terminal")) return <CompositeAppIcon source="copilot" surface="terminal" />;
  if (kind.includes("cursor")) return <Code2 className="h-4 w-4" aria-hidden />;
  if (kind.includes("copilot")) return <Github className="h-4 w-4" aria-hidden />;
  if (kind.includes("desktop local agent") || kind.includes("desktop app") || surface === "local_agent") return <AppWindow className="h-4 w-4" aria-hidden />;
  if (kind.includes("claude")) return <ClaudeIcon />;
  if (kind.includes("vs code") || kind.includes("vscode") || surface === "vscode_extension") return <VsCodeIcon />;
  if (kind.includes("codex app") || kind.includes("subagent") || surface === "codex_app_cloud") return <CodexAppIcon />;
  if (kind.includes("codex") || kind.includes("agent")) return <CodexIcon />;
  if (kind.includes("exec") || surface === "codex_exec") return <Code2 className="h-4 w-4" aria-hidden />;
  if (kind.includes("terminal") || kind.includes("cli") || surface === "terminal_cli") return <SquareTerminal className="h-4 w-4" aria-hidden />;
  if (!app) return <Blocks className="h-4 w-4" aria-hidden />;
  return <MonitorCog className="h-4 w-4" aria-hidden />;
}

function ModelIcon({ model }: { model?: string | undefined }) {
  const kind = (model ?? "").toLowerCase();
  if (kind.includes("claude") || kind.includes("opus") || kind.includes("sonnet") || kind.includes("haiku")) return <ClaudeIcon />;
  if (kind.includes("gpt") || kind.includes("o1") || kind.includes("o3") || kind.includes("o4") || kind.includes("openai")) return <CodexIcon />;
  if (kind.includes("gemini")) return <Sparkles className="h-4 w-4" aria-hidden />;
  if (kind.includes("unknown") || !kind) return <Cpu className="h-4 w-4" aria-hidden />;
  return <BrainCircuit className="h-4 w-4" aria-hidden />;
}

function CompositeAppIcon({ source, surface }: { source: "codex" | "claude" | "copilot"; surface: "vscode" | "terminal" }) {
  return (
    <span className={`combo-icon combo-icon-${source}-${surface}`} aria-hidden>
      <span className="combo-icon-main">
        {surface === "vscode" ? <VsCodeIcon /> : <SquareTerminal className="brand-icon terminal-combo-icon" aria-hidden />}
      </span>
      <span className="combo-icon-corner">
        {source === "codex" ? <CodexIcon /> : source === "claude" ? <ClaudeIcon /> : <Github className="brand-icon" aria-hidden />}
      </span>
    </span>
  );
}

function VsCodeIcon() {
  return (
    <svg className="brand-icon vscode-icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M17.85 2.7 8.6 11.1 3.35 7.1 2 8.05v7.9l1.35.95 5.25-4 9.25 8.4L22 19.55V4.45L17.85 2.7Z" fill="#007ACC" />
      <path d="M17.85 7.05 11.2 12l6.65 4.95V7.05Z" fill="#1F9CF0" />
      <path d="M3.35 7.1 8.6 12l-5.25 4.9L2 15.95v-7.9l1.35-.95Z" fill="#40B6FF" />
    </svg>
  );
}

function CodexIcon() {
  return (
    <svg className="brand-icon codex-icon" viewBox="0 0 24 24" aria-hidden>
      <rect x="3" y="3" width="18" height="18" rx="5" fill="currentColor" opacity="0.16" />
      <path d="M8.4 7.7 4.9 11.2a1.1 1.1 0 0 0 0 1.6l3.5 3.5 1.25-1.25L6.9 12l2.75-3.05L8.4 7.7Z" fill="currentColor" />
      <path d="M15.6 7.7 14.35 8.95 17.1 12l-2.75 3.05 1.25 1.25 3.5-3.5a1.1 1.1 0 0 0 0-1.6l-3.5-3.5Z" fill="currentColor" />
      <path d="M11.15 17.2 13.2 6.8h1.65L12.8 17.2h-1.65Z" fill="currentColor" />
    </svg>
  );
}

function CodexAppIcon() {
  return (
    <svg className="brand-icon codex-app-icon" viewBox="0 0 24 24" aria-hidden>
      <rect x="2.8" y="2.8" width="18.4" height="18.4" rx="5.2" fill="#f8fafc" />
      <rect x="5.7" y="6.1" width="12.6" height="11.8" rx="4.2" fill="url(#codexAppGradient)" />
      <path d="M9.4 9.1 7.3 11.2a1.1 1.1 0 0 0 0 1.6l2.1 2.1 1.08-1.08L8.9 12l1.58-1.82L9.4 9.1Z" fill="white" opacity="0.92" />
      <path d="M14.6 9.1 13.52 10.18 15.1 12l-1.58 1.82 1.08 1.08 2.1-2.1a1.1 1.1 0 0 0 0-1.6l-2.1-2.1Z" fill="white" opacity="0.92" />
      <path d="M11.4 15.1 12.6 8.9h1.25l-1.2 6.2H11.4Z" fill="white" opacity="0.92" />
      <defs>
        <linearGradient id="codexAppGradient" x1="5.7" y1="6.1" x2="18.3" y2="17.9" gradientUnits="userSpaceOnUse">
          <stop stopColor="#8b5cf6" />
          <stop offset="0.55" stopColor="#6366f1" />
          <stop offset="1" stopColor="#60a5fa" />
        </linearGradient>
      </defs>
    </svg>
  );
}

function ClaudeIcon() {
  return (
    <svg className="brand-icon claude-icon" viewBox="0 0 24 24" aria-hidden>
      <rect x="2.5" y="2.5" width="19" height="19" rx="5.2" fill="currentColor" />
      <path d="M12 5.3v13.4M12 5.3v13.4M5.3 12h13.4M7.3 7.3l9.4 9.4M16.7 7.3l-9.4 9.4M8.1 5.9l7.8 12.2M15.9 5.9 8.1 18.1M5.9 8.1l12.2 7.8M18.1 8.1 5.9 15.9" stroke="white" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="12" cy="12" r="2" fill="white" />
    </svg>
  );
}

function NpmIcon() {
  return (
    <svg className="brand-icon npm-icon" viewBox="0 0 24 24" aria-hidden>
      <rect x="2.5" y="6" width="19" height="12" rx="2" fill="currentColor" />
      <path d="M5.6 15.2V8.8h12.8v6.4h-3.2v-4h-1.6v4H5.6Z" fill="#fff" />
    </svg>
  );
}

function DateInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input type="date" value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function QuickLink({ href, label, icon, tone }: { href: string; label: string; icon: React.ReactNode; tone: "github" | "npm" }) {
  return (
    <a className={`quick-link quick-link-${tone}`} href={href} target="_blank" rel="noreferrer" title={label}>
      <span className="quick-link-icon" aria-hidden>{icon}</span>
      <span className="quick-link-label">{label}</span>
      <ExternalLink className="quick-link-external h-3.5 w-3.5" aria-hidden />
    </a>
  );
}

function MetricHelpPopover({
  title,
  mainValue,
  body,
  note,
  breakdown,
  footer,
  trigger,
}: {
  title: string;
  mainValue?: React.ReactNode;
  body: string;
  note?: string;
  breakdown?: MetricBreakdownRow[] | undefined;
  footer?: React.ReactNode;
  trigger?: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  const [pinned, setPinned] = React.useState(false);
  const [position, setPosition] = React.useState<PopoverPosition>({ top: 0, left: 0 });
  const triggerRef = React.useRef<HTMLButtonElement | HTMLSpanElement>(null);
  const popoverRef = React.useRef<HTMLDivElement>(null);
  const closeTimer = React.useRef<number | undefined>(undefined);

  const updatePosition = React.useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl) return;
    const rect = triggerEl.getBoundingClientRect();
    const width = Math.min(420, window.innerWidth - 24);
    const canOpenRight = window.innerWidth - rect.right > width + 18;
    const canOpenLeft = rect.left > width + 18;
    const left = canOpenRight
      ? rect.right + 10
      : canOpenLeft
        ? rect.left - width - 10
        : Math.min(Math.max(12, rect.left + rect.width / 2 - width / 2), window.innerWidth - width - 12);
    const top = Math.min(Math.max(12, rect.top - 12), window.innerHeight - 240);
    setPosition({ top: Math.max(12, top), left });
  }, []);

  const show = React.useCallback((nextPinned = false) => {
    window.clearTimeout(closeTimer.current);
    updatePosition();
    setOpen(true);
    if (nextPinned) setPinned(true);
  }, [updatePosition]);

  const close = React.useCallback(() => {
    window.clearTimeout(closeTimer.current);
    setOpen(false);
    setPinned(false);
  }, []);

  const scheduleClose = React.useCallback(() => {
    if (pinned) return;
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setOpen(false), 120);
  }, [pinned]);

  React.useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    const handlePointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      close();
    };
    const handleLayout = () => updatePosition();
    document.addEventListener("keydown", handleKey);
    document.addEventListener("pointerdown", handlePointer);
    window.addEventListener("resize", handleLayout);
    window.addEventListener("scroll", handleLayout, true);
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.removeEventListener("pointerdown", handlePointer);
      window.removeEventListener("resize", handleLayout);
      window.removeEventListener("scroll", handleLayout, true);
    };
  }, [close, open, updatePosition]);

  React.useLayoutEffect(() => {
    if (!open || !popoverRef.current) return;
    const rect = popoverRef.current.getBoundingClientRect();
    const nextTop = Math.min(Math.max(12, position.top), Math.max(12, window.innerHeight - rect.height - 12));
    const nextLeft = Math.min(Math.max(12, position.left), Math.max(12, window.innerWidth - rect.width - 12));
    if (Math.abs(nextTop - position.top) > 1 || Math.abs(nextLeft - position.left) > 1) setPosition((current) => ({ ...current, top: nextTop, left: nextLeft }));
  }, [open, position.left, position.top]);

  React.useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  const popover = open ? (
    <div
      className="metric-popover"
      ref={popoverRef}
      style={{ top: position.top, left: position.left }}
      role="dialog"
      aria-label={title}
      onMouseEnter={() => window.clearTimeout(closeTimer.current)}
      onMouseLeave={scheduleClose}
    >
      <div className="metric-popover-header">
        <div>
          <div className="metric-popover-title">{title}</div>
          {mainValue !== undefined ? <div className="metric-popover-value">{mainValue}</div> : null}
        </div>
        {pinned ? (
          <button className="metric-popover-close" type="button" onClick={close} aria-label="Close popover">
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        ) : null}
      </div>
      <p className="metric-popover-body">{body}</p>
      {note ? <p className="metric-popover-note">{note}</p> : null}
      {breakdown?.length ? (
        <div className="metric-popover-section">
          {breakdown.map((row) => (
            <div className="metric-popover-row" key={row.label}>
              <span>{row.label}</span>
              <strong title={row.detail}>{row.value}</strong>
            </div>
          ))}
        </div>
      ) : null}
      {footer ? <div className="metric-popover-footer">{footer}</div> : null}
    </div>
  ) : null;

  if (trigger) {
    return (
      <>
        <span
          className="metric-popover-trigger-wrap"
          ref={triggerRef as React.RefObject<HTMLSpanElement>}
          role="button"
          tabIndex={0}
          aria-haspopup="dialog"
          aria-expanded={open}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            // Keep Enter/Space from also activating a surrounding row.
            event.stopPropagation();
            if (pinned && open) close();
            else show(true);
          }}
          onMouseEnter={() => show(false)}
          onMouseLeave={scheduleClose}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (pinned && open) close();
            else show(true);
          }}
        >
          {trigger}
        </span>
        {popover}
      </>
    );
  }

  return (
    <>
      <button
        className="metric-help-button"
        type="button"
        ref={triggerRef as React.RefObject<HTMLButtonElement>}
        onMouseEnter={() => show(false)}
        onMouseLeave={scheduleClose}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (pinned && open) close();
          else show(true);
        }}
        aria-label={`About ${title}`}
        aria-expanded={open}
      >
        <Info className="h-3.5 w-3.5" aria-hidden />
      </button>
      {popover}
    </>
  );
}

function CostBreakdownPopover({
  value,
  session,
  breakdown,
  trigger,
}: {
  value: number | undefined;
  session?: Session | undefined;
  breakdown?: CostBreakdown | undefined;
  trigger?: React.ReactNode;
}) {
  const tokenBreakdown = session ?? breakdown;
  const gapNote = value === undefined ? "" : costGapNote(session ? { unpricedTokens: unpricedTokensOf(session) } : breakdown ?? {});
  const rows = hasTokenSplit(tokenBreakdown)
    ? [
      { label: "Total input", value: tokens(tokenBreakdown.inputTokens), detail: tokensExact(tokenBreakdown.inputTokens) },
      { label: "Cached input", value: tokens(tokenBreakdown.cachedInputTokens), detail: tokensExact(tokenBreakdown.cachedInputTokens) },
      { label: "Output", value: tokens(tokenBreakdown.outputTokens), detail: tokensExact(tokenBreakdown.outputTokens) },
      { label: "Reasoning", value: tokens(tokenBreakdown.reasoningTokens), detail: tokensExact(tokenBreakdown.reasoningTokens) },
      ...(unsplitTokens(tokenBreakdown) ? [{ label: "No input/output split", value: tokens(unsplitTokens(tokenBreakdown)), detail: tokensExact(unsplitTokens(tokenBreakdown)) }] : []),
    ]
    : undefined;
  return (
    <MetricHelpPopover
      title="API-equivalent cost"
      mainValue={value === undefined ? "Unavailable" : costLabel({ ...tokenBreakdown, estimatedCostUsd: value })}
      body="Estimated from local token counts using RepoSpend's local pricing table."
      note={`${gapNote}This is not your actual subscription bill. Subscription users may not pay this amount directly.`}
      breakdown={rows}
      footer={<a className="text-button" href="/settings">View pricing assumptions</a>}
      trigger={trigger}
    />
  );
}

type TokenSplit = Pick<Summary, "inputTokens" | "cachedInputTokens" | "outputTokens" | "reasoningTokens">;
type CostBreakdown = Partial<TokenSplit> & CostCoverage & { totalTokens?: number | undefined };

function hasTokenSplit(value: CostBreakdown | undefined): value is TokenSplit & CostBreakdown {
  return value?.inputTokens !== undefined;
}

function CostValue({ value, label, session, breakdown }: { value: number | undefined; label?: string; session?: Session; breakdown?: CostBreakdown }) {
  return (
    <CostBreakdownPopover value={value} session={session} breakdown={breakdown} trigger={<span className="value-with-detail cost-value">{label ?? costLabel({ ...(session ?? breakdown), estimatedCostUsd: value })}</span>} />
  );
}

function TokenValue({ value, showUnit = true }: { value: number; showUnit?: boolean }) {
  return (
    <span className="value-with-detail" title={tokensExact(value)}>
      {showUnit ? tokens(value) : compactNumber(value)}
    </span>
  );
}

function CountValue({ value, noun, showUnit = true }: { value: number; noun: string; showUnit?: boolean }) {
  return (
    <span className="value-with-detail" title={countExact(value, noun)}>
      {showUnit ? count(value, noun) : compactNumber(value)}
    </span>
  );
}

function PercentValue({ value }: { value: number }) {
  return (
    <span className="value-with-detail" title={percentExact(value)}>
      {percent(value)}
    </span>
  );
}

function TokenIntensityValue({ label, title }: { label: string; title: string }) {
  return (
    <MetricHelpPopover
      title="Tokens per edit"
      mainValue={label}
      body="Tokens per edit estimates how many tokens were used for each detected file edit."
      note={title}
      trigger={<span className="value-with-detail">{label}</span>}
    />
  );
}

type BadgeTone = "critical" | "warning" | "info" | "good" | "neutral";
type WarningBadgeItem = { label: string; title: string; tone: BadgeTone };

function Badge({ label, title, tone }: { label: string; title?: string | undefined; tone?: BadgeTone | undefined }) {
  const className = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const toneClass = tone ? ` badge-${tone}` : "";
  return <span className={`status-badge status-${className}${toneClass}`} title={title}>{label.replaceAll("_", " ")}</span>;
}

function OutcomeBadge({ outcome }: { outcome: Session["sessionOutcome"] }) {
  const tone: BadgeTone = outcome === "completed" ? "good" : outcome === "failed" || outcome === "partial" ? "warning" : "neutral";
  return <Badge label={outcomeLabel(outcome)} title={outcomeTitle(outcome)} tone={tone} />;
}

function BadgeRow({ labels }: { labels: string[] }) {
  if (!labels.length) return <span className="text-xs text-slate-500">No warnings</span>;
  const prioritized = prioritizeBadges(labels);
  const visibleCount = prioritized.length > 3 ? 2 : 3;
  const visible = prioritized.slice(0, visibleCount);
  const hiddenLabels = prioritized.slice(visible.length);
  const hiddenLabel = hiddenLabels.length === 1 ? hiddenLabels[0] : undefined;
  return (
    <div className="badge-row">
      {visible.map((label) => (
        <Badge key={label} label={label} />
      ))}
      {hiddenLabel ? <Badge label={hiddenLabel} /> : null}
      {hiddenLabels.length > 1 ? <span className="status-badge" title={hiddenLabels.join("\n")}>+{hiddenLabels.length} more</span> : null}
    </div>
  );
}

function RepoWarningBadges({ warnings, commandIssueCount }: { warnings: string[]; commandIssueCount: number }) {
  let badges = warnings.map(repoWarningBadgeItem);
  if (commandIssueCount > 0) {
    badges = badges.filter((badge) => badge.label !== "Command issues" && badge.label !== "Possible failed commands");
    badges.unshift({
      label: count(commandIssueCount, "possible failed command"),
      title: `${count(commandIssueCount, "possible failed command")} detected in this repo or folder.`,
      tone: "critical",
    });
  }
  const prioritized = prioritizeWarningBadges(badges);
  if (!prioritized.length) return <span className="text-xs text-slate-500">None</span>;
  const visibleCount = prioritized.length > 3 ? 2 : 3;
  const visible = prioritized.slice(0, visibleCount);
  const hidden = prioritized.slice(visible.length);
  const hiddenLabel = hidden.length === 1 ? hidden[0] : undefined;
  return (
    <div className="badge-row warning-badge-row">
      {visible.map((badge) => (
        <Badge key={`${badge.label}-${badge.tone}`} label={badge.label} title={badge.title} tone={badge.tone} />
      ))}
      {hiddenLabel ? <Badge label={hiddenLabel.label} title={hiddenLabel.title} tone={hiddenLabel.tone} /> : null}
      {hidden.length > 1 ? (
        <Badge
          label={`+${hidden.length} more`}
          title={hidden.map((badge) => `${badge.label}: ${badge.title}`).join("\n")}
          tone="neutral"
        />
      ) : null}
    </div>
  );
}

function prioritizeBadges(labels: string[]): string[] {
  const priority = ["Possible failed command", "Command issue", "Command issues detected", "High token", "No edits", "Unknown repo/folder", "Repo/folder unverified", "Unknown surface", "Files edited", "Partial", "Completed"];
  return [...new Set(labels)].sort((a, b) => {
    const aIndex = priority.indexOf(a);
    const bIndex = priority.indexOf(b);
    return (aIndex === -1 ? 999 : aIndex) - (bIndex === -1 ? 999 : bIndex) || a.localeCompare(b);
  });
}

function repoWarningBadgeItem(warning: string): WarningBadgeItem {
  const normalized = warning.toLowerCase().replace(/[:_]+/g, " ");
  const title = readableWarning(warning);
  if (warning.toLowerCase() === "unknown_request_context") return { label: "Missing request lengths", title, tone: "warning" };
  if (warning.toLowerCase().startsWith("unknown_pricing_model:")) return { label: "Unpriced request model", title, tone: "warning" };
  if (warning.toLowerCase().startsWith("inherited_pricing:")) return { label: "Inherited rate", title, tone: "info" };
  if (warning.toLowerCase().startsWith("free_model:")) return { label: "Free model", title, tone: "info" };
  if (warning.toLowerCase().startsWith("local_zero:")) return { label: "Local $0 rate", title, tone: "info" };
  if (normalized === "codex cumulative checkpoint without request detail") return { label: "Incomplete Codex coverage", title, tone: "warning" };
  if (warning.toLowerCase().startsWith("assumed_short_context_rates:")) return { label: "Short-context assumed", title, tone: "info" };
  if (warning.toLowerCase().startsWith("missing_long_context_pricing:")) return { label: "Long-context card missing", title, tone: "warning" };
  if (normalized === "expensive session concentration") return { label: "Cost concentration", title, tone: "warning" };
  if (normalized === "failed commands" || normalized === "command issues") return { label: "Possible failed commands", title, tone: "critical" };
  if (normalized === "repo unverified no git root") return { label: "Repo unverified", title, tone: "info" };
  if (normalized === "copilot missing cwd") return { label: "Missing workspace", title, tone: "info" };
  if (normalized === "claude local commands only") return { label: "Local commands only", title, tone: "info" };
  if (normalized === "claude synthetic zero usage") return { label: "Synthetic marker", title, tone: "warning" };
  if (normalized === "unknown pricing" || normalized === "unknown cost") return { label: "Unpriced", title, tone: "warning" };
  if (normalized === "missing token breakdown") return { label: "Missing token split", title, tone: "warning" };
  if (normalized === "low cache rate") return { label: "Low cache", title, tone: "warning" };
  if (normalized === "output heavy sessions") return { label: "Output heavy", title, tone: "info" };
  if (normalized === "high-token no-edit") return { label: "High-token no-edit", title, tone: "warning" };
  if (normalized === "claude session split by activity day") return { label: "Day split", title, tone: "info" };
  if (normalized === "duplicate or stale token snapshots skipped") return { label: "Stale snapshots", title, tone: "info" };
  if (normalized === "token direct usage ignored after cumulative snapshot") return { label: "Token snapshots", title, tone: "info" };
  if (normalized.startsWith("invalid token snapshots")) return { label: "Invalid snapshots", title, tone: "warning" };
  if (normalized === "copilot partial token breakdown") return { label: "Partial token split", title, tone: "warning" };
  if (normalized === "copilot duplicate session merged") return { label: "Merged duplicate", title, tone: "info" };
  if (normalized === "model inferred from import source") return { label: "Inferred model", title, tone: "info" };
  return { label: capitalizeSentence(warning.replaceAll("_", " ")), title, tone: "info" };
}

function prioritizeWarningBadges(badges: WarningBadgeItem[]): WarningBadgeItem[] {
  const priority: Record<BadgeTone, number> = { critical: 0, warning: 1, info: 2, good: 3, neutral: 4 };
  const unique = new Map<string, WarningBadgeItem>();
  badges.forEach((badge) => {
    if (!unique.has(badge.label)) unique.set(badge.label, badge);
  });
  return [...unique.values()].sort((a, b) => priority[a.tone] - priority[b.tone] || a.label.localeCompare(b.label));
}

function capitalizeSentence(value: string): string {
  const trimmed = value.trim();
  return trimmed ? `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}` : trimmed;
}

function CompactionSummary({ compaction }: { compaction: Session["compaction"] }) {
  if (!compaction || compaction.count === 0) {
    return <span className="text-slate-500">None</span>;
  }
  const parts: string[] = [];
  if (compaction.autoCount > 0) parts.push(`${compaction.autoCount} auto`);
  if (compaction.manualCount > 0) parts.push(`${compaction.manualCount} manual`);
  return (
    <span>
      {compaction.count}
      {parts.length ? <span className="ml-1 text-xs font-normal text-slate-500">({parts.join(", ")})</span> : null}
    </span>
  );
}

function compactionHelpText(compaction: Session["compaction"]): React.ReactNode {
  if (!compaction || compaction.count === 0) {
    return <span className="ml-1 text-xs text-slate-400" title="No context compactions were observed in this session.">ℹ</span>;
  }
  const title = `${compaction.count} compaction event${compaction.count === 1 ? "" : "s"} — ${compaction.autoCount} auto, ${compaction.manualCount} manual. Auto compactions are triggered when the context window fills up; manual compactions are user-initiated via /compact.`;
  return <span className="ml-1 text-xs text-slate-400" title={title}>ℹ</span>;
}

function CompactionEventList({ compaction }: { compaction: NonNullable<Session["compaction"]> }) {
  if (!compaction.events.length) {
    return (
      <p className="detail-muted">
        {compaction.count} compaction{compaction.count === 1 ? "" : "s"} ({compaction.autoCount} auto, {compaction.manualCount} manual). No timestamps were recorded for individual events.
      </p>
    );
  }
  return (
    <ol className="space-y-2 text-sm">
      {compaction.events.map((event, index) => (
        <li className="flex items-center justify-between gap-3 border border-line bg-white px-3 py-2" key={`${event.timestamp ?? "no-ts"}-${index}`}>
          <span className="font-mono text-xs text-slate-600">{event.timestamp ? formatDateTime(event.timestamp) : `Event ${index + 1}`}</span>
          <Badge label={event.trigger === "manual" ? "Manual (/compact)" : "Auto"} />
        </li>
      ))}
    </ol>
  );
}

function MiniStat({ label, value, help, detail }: { label: string; value: React.ReactNode; help?: React.ReactNode; detail?: React.ReactNode }) {
  return (
    <div className="mini-stat">
      <div className="mini-stat-label">{label}{help}</div>
      <div className="mini-stat-value">{value}</div>
      {detail ? <div className="mini-stat-detail">{detail}</div> : null}
    </div>
  );
}

function buildWarnings(repo: UsageGroup, sessions: Session[]): string[] {
  const warnings = new Set(repo.warnings);
  const knownCosts = sessions.filter((session) => session.estimatedCostUsd !== undefined);
  const totalCost = knownCosts.reduce((sum, session) => sum + (session.estimatedCostUsd ?? 0), 0);
  const maxCost = Math.max(0, ...knownCosts.map((session) => session.estimatedCostUsd ?? 0));
  if (totalCost > 0 && maxCost / totalCost > 0.5) warnings.add("expensive_session_concentration");
  if (repo.inputTokens > 0 && repo.cachedInputTokens / repo.inputTokens < 0.1) warnings.add("low_cache_rate");
  if (repo.totalTokens > 0 && repo.outputTokens / repo.totalTokens > 0.5) warnings.add("output_heavy_sessions");
  if (sessions.some((session) => session.estimatedCostUsd === undefined || unpricedTokensOf(session) > 0)) warnings.add("unknown_pricing");
  return [...warnings].sort();
}

/** Aborts once `scope` is left, so the local server stops reading for it. Switching pages within a scope keeps its requests. */
function useScopeAbort(scope: string): React.MutableRefObject<AbortController> {
  const stop = React.useRef(new AbortController());
  React.useEffect(() => () => {
    stop.current.abort();
    stop.current = new AbortController();
  }, [scope]);
  return stop;
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await apiFetch(url, signal ? { signal } : undefined);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.json() as Promise<T>;
}

async function savePricing(models: Record<string, ModelPricing>): Promise<PricingResponse> {
  const response = await apiFetch("/api/settings/pricing", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ models }),
  });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.json() as Promise<PricingResponse>;
}

async function saveConfig(config: RepoSpendConfig): Promise<{ path: string; config: RepoSpendConfig }> {
  const response = await apiFetch("/api/settings/config", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(config),
  });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.json() as Promise<{ path: string; config: RepoSpendConfig }>;
}

async function clearLocalData(): Promise<{ path: string; removed: boolean }> {
  const response = await apiFetch("/api/settings/local-data", { method: "DELETE" });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.json() as Promise<{ path: string; removed: boolean }>;
}

async function clearParseCache(): Promise<{ path: string; removed: boolean }> {
  const response = await apiFetch("/api/settings/cache", { method: "DELETE" });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.json() as Promise<{ path: string; removed: boolean }>;
}

async function copyText(value: string, setStatus: (status: string | null) => void): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
    setStatus("Copied");
    window.setTimeout(() => setStatus(null), 1800);
  } catch {
    setStatus("Copy failed");
    window.setTimeout(() => setStatus(null), 1800);
  }
}


const root = ReactDOM.createRoot(document.getElementById("root")!);
// The static host falls back to the overview file for unmatched navigations.
function initialDemoPage() {
  const path = location.pathname.replace(/%2f/gi, "/").replace(/\/{2,}/g, "/").replace(/\/$/, "") || "/";
  return pages.find(page => page.path === (path === "/commands" ? "/agent-friction" : path));
}
const initialPage = publicDemo ? initialDemoPage() : undefined;
if (publicDemo && !initialPage) {
  syncDemoHead(undefined);
  root.render(<main className="mx-auto max-w-xl space-y-4 p-8">
    <h1 className="text-xl font-semibold">Demo page not found</h1>
    <a className="text-[#78f3dd] underline" href="/">Open the RepoSpend overview</a>
  </main>);
} else {
  // Older comparison sessions need a wider range than the default sample week.
  if (initialPage?.search) {
    const params = new URLSearchParams(location.search);
    if (!params.has("range")) {
      params.set("range", "last14");
      history.replaceState(history.state, "", initialPage.path + "?" + params + location.hash);
    }
  }
  root.render(<React.StrictMode><App /></React.StrictMode>);
}
