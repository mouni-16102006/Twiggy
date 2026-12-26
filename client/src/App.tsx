import { useEffect, useRef, useState } from "react";
import {
  cancelOrderApi,
  clearCartApi,
  fetchCart,
  fetchOrders,
  getMe,
  getStoredToken,
  login,
  setStoredToken,
  signup,
  updateCartQty,
  updateProfile,
} from "./api";
import type {
  CartSummary,
  ChatMessage,
  Diet,
  DishRecommendation,
  OrderPreview,
  OrderRecord,
  OrderStatus,
  ToolTrace,
  UserProfile,
} from "./types";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  Mail,
  MessageSquare,
  Mic,
  MicOff,
  Send,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  User,
  Utensils,
  X,
  Zap,
} from "lucide-react";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["peanut", "dairy", "gluten", "soy", "shellfish", "egg", "tree_nut"];
const ORDER_STEPS: OrderStatus[] = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

const QUICK_PROMPTS = [
  "Order something spicy under ₹300 that arrives in 30 minutes, no peanuts",
  "Get me a light lunch under ₹250",
  "Make it two",
  "Swap it for something less spicy",
  "Order my usual",
];

function formatMarkdownText(text: string) {
  return text.split("\n").map((line, i) => {
    const html = line
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/`(.+?)`/g, '<code class="px-1 py-0.5 rounded bg-stone-200/70 text-xs font-mono">$1</code>');
    return <p key={i} className={line === "" ? "h-2" : "leading-relaxed"} dangerouslySetInnerHTML={{ __html: html }} />;
  });
}

export function App() {
  const [token, setToken] = useState<string | null>(getStoredToken());
  const [user, setUser] = useState<UserProfile | null>(null);
  const [usual, setUsual] = useState<{ dish_name: string; restaurant_name: string; count: number } | null>(null);

  // Auth form state
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [locationQuery, setLocationQuery] = useState("");
  const [showOffers, setShowOffers] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [signupAddress, setSignupAddress] = useState("");
  const [diet, setDiet] = useState<Diet>("veg");
  const [city, setCity] = useState("Bengaluru");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  // App state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [activeTools, setActiveTools] = useState<Array<{ id: string; name: string; done: boolean; ok?: boolean; summary?: string }>>([]);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const [cart, setCart] = useState<CartSummary | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [showProfile, setShowProfile] = useState(false);
  const [copiedMcp, setCopiedMcp] = useState(false);
  const [listening, setListening] = useState(false);
  const [sessionId] = useState(() => `web_${Date.now()}`);

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, activeTools, streaming]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    (async () => {
      try {
        const [meRes, cartRes, ordersRes] = await Promise.all([getMe(), fetchCart(), fetchOrders()]);
        if (cancelled) return;
        setUser(meRes.user);
        setUsual(meRes.usual);
        setCart(cartRes.cart);
        setOrders(ordersRes.orders);
        setMessages([
          {
            id: "welcome",
            role: "assistant",
            content: `Namaste **${meRes.user.name}**! I'm **Genie**, your Twiggy AI assistant.\n\nYour guardrails are active: **${meRes.user.diet.toUpperCase()}** in **${meRes.user.city}**${
              meRes.user.allergens.length ? ` · No **${meRes.user.allergens.join(", ")}**` : ""
            } · Default budget **₹${meRes.user.budget}**.\n${
              meRes.usual
                ? `\nWant **your usual** (${meRes.usual.dish_name} from ${meRes.usual.restaurant_name}) or something new today?`
                : "\nTell me what you're craving — in English or Hinglish!"
            }`,
          },
        ]);
      } catch {
        setStoredToken(null);
        setToken(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Live order tracking SSE
  useEffect(() => {
    if (!token) return;
    const es = new EventSource(`/api/orders/stream?token=${encodeURIComponent(token)}`);
    es.addEventListener("order_update", (ev) => {
      try {
        const updated = JSON.parse(ev.data) as OrderRecord;
        setOrders((prev) => {
          const exists = prev.some((o) => o.id === updated.id);
          if (exists) return prev.map((o) => (o.id === updated.id ? updated : o));
          return [updated, ...prev];
        });
      } catch {
        // ignore parse errors
      }
    });
    return () => es.close();
  }, [token]);

  const passwordChecks = [
    { label: "8+ characters", ok: password.length >= 8 },
    { label: "Uppercase (A-Z)", ok: /[A-Z]/.test(password) },
    { label: "Lowercase (a-z)", ok: /[a-z]/.test(password) },
    { label: "Number (0-9)", ok: /[0-9]/.test(password) },
    { label: "Special (!@#$...)", ok: /[^A-Za-z0-9]/.test(password) },
  ];
  const passwordScore = passwordChecks.filter((c) => c.ok).length;
  const isStrongPassword = passwordScore === passwordChecks.length;

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    if (authMode === "signup" && !isStrongPassword) {
      setAuthError("Please choose a strong password meeting all 5 requirements below.");
      return;
    }
    setAuthLoading(true);
    try {
      const res =
        authMode === "login"
          ? await login(email, password)
          : await signup({
              email,
              password,
              name: name || email.split("@")[0],
              phone: phone.trim(),
              diet,
              allergens: [],
              city,
              address: signupAddress.trim(),
              budget: 500,
            });
      setStoredToken(res.token);
      setToken(res.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setAuthLoading(false);
    }
  }

  function handleLogout() {
    setStoredToken(null);
    setToken(null);
    setUser(null);
    setMessages([]);
    setCart(null);
    setOrders([]);
  }

  async function sendMessage(textOverride?: string) {
    const content = (textOverride ?? input).trim();
    if (!content || streaming || !token) return;

    if (!textOverride) setInput("");
    const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: "user", content };
    setMessages((prev) => [...prev, userMsg]);
    setStreaming(true);
    setActiveTools([]);

    try {
      const resp = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ message: content, session_id: sessionId, stream: true }),
      });

      if (!resp.ok || !resp.body) {
        throw new Error(`Chat request failed (${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let currentEvent = "";
      let replyText = "";
      let collectedTraces: ToolTrace[] = [];
      let preview: OrderPreview | null = null;
      let order: OrderRecord | null = null;
      let recommendations: DishRecommendation[] = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const rawLine of lines) {
          const line = rawLine.trimEnd();
          if (line.startsWith("event:")) {
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            const payload = JSON.parse(line.slice(5).trim());
            if (currentEvent === "tool_start") {
              setActiveTools((prev) => [...prev, { id: payload.id, name: payload.name, done: false }]);
            } else if (currentEvent === "tool_end") {
              const trace = payload as ToolTrace;
              collectedTraces = [...collectedTraces, trace];
              setActiveTools((prev) =>
                prev.map((t) =>
                  t.id === trace.id ? { ...t, done: true, ok: trace.ok, summary: trace.result_summary } : t
                )
              );
            } else if (currentEvent === "cart_update") {
              setCart(payload as CartSummary);
            } else if (currentEvent === "preview") {
              preview = payload as OrderPreview;
            } else if (currentEvent === "order_update") {
              order = payload as OrderRecord;
              setOrders((prev) => {
                const exists = prev.some((o) => o.id === order!.id);
                return exists ? prev.map((o) => (o.id === order!.id ? order! : o)) : [order!, ...prev];
              });
            } else if (currentEvent === "text_delta") {
              replyText += String(payload);
            } else if (currentEvent === "done") {
              const doneRes = payload as {
                reply: string;
                tool_calls: ToolTrace[];
                cart: CartSummary;
                preview: OrderPreview | null;
                order: OrderRecord | null;
                recommendations?: DishRecommendation[];
              };
              replyText = doneRes.reply || replyText;
              collectedTraces = doneRes.tool_calls || collectedTraces;
              setCart(doneRes.cart);
              preview = doneRes.preview;
              order = doneRes.order;
              recommendations = doneRes.recommendations || [];
            }
          }
        }
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: "assistant",
          content: replyText || "Done!",
          tool_calls: collectedTraces,
          preview,
          order,
          recommendations,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: "assistant",
          content: `Oops — ${err instanceof Error ? err.message : "something went wrong"}.`,
        },
      ]);
    } finally {
      setStreaming(false);
      setActiveTools([]);
    }
  }

  function toggleVoiceInput() {
    const SpeechRec = (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
    if (!SpeechRec) {
      alert("Speech recognition is not supported in this browser.");
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rec = new (SpeechRec as any)();
    rec.lang = "en-IN";
    rec.interimResults = false;
    setListening(true);
    rec.onresult = (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => {
      const transcript = ev.results[0]?.[0]?.transcript || "";
      setListening(false);
      if (transcript) {
        setInput(transcript);
        sendMessage(transcript);
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    const res = await updateProfile({
      name: user.name,
      phone: user.phone,
      diet: user.diet,
      allergens: user.allergens,
      city: user.city,
      address: user.address,
      budget: user.budget,
    });
    setUser(res.user);
    const cartRes = await fetchCart();
    setCart(cartRes.cart);
    setShowProfile(false);
  }

  if (!token || !user) {
    return (
      <div className="min-h-screen bg-[#FAF3EA] text-[#2C1A0E] relative overflow-hidden flex flex-col">
        {/* Soft organic cream/tan background blobs */}
        <div className="pointer-events-none absolute -top-24 left-[42%] w-80 h-56 rounded-full bg-[#EFE2D2]/80 blur-xl" />
        <div className="pointer-events-none absolute bottom-0 right-0 w-96 h-72 rounded-full bg-[#EFE2D2]/60 blur-2xl" />

        {/* Top Navbar */}
        <header className="relative z-10 max-w-6xl w-full mx-auto px-6 sm:px-10 pt-6 pb-4 flex items-center justify-between">
          <div className="flex items-center gap-8">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-full bg-[#EAD6C0] text-[#5C3419] flex items-center justify-center">
                <Utensils className="w-4 h-4" />
              </div>
              <span className="font-serif font-bold text-2xl tracking-tight text-[#2C1A0E]">twiggy</span>
            </div>

            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-stone-600">
              <button
                type="button"
                onClick={() => setShowOffers(false)}
                className="text-[#2C1A0E] font-semibold border-b-2 border-[#8B4513] pb-0.5"
              >
                Home
              </button>
              <button
                type="button"
                onClick={() => setShowOffers((v) => !v)}
                className="hover:text-[#8B4513] transition"
              >
                Explore
              </button>
              <button
                type="button"
                onClick={() => setShowOffers(true)}
                className="hover:text-[#8B4513] transition"
              >
                About
              </button>
              <button
                type="button"
                onClick={() => setShowOffers(true)}
                className="hover:text-[#8B4513] transition"
              >
                Help
              </button>
            </nav>
          </div>

          <div className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#F5E6CF] border border-[#E7CFAF] text-xs font-semibold text-[#6F4E37]">
            <Sparkles className="w-3.5 h-3.5 text-[#8B4513]" />
            Powered by MCP
          </div>
        </header>

        {/* Main 2-column Hero + Auth Card */}
        <main className="relative z-10 flex-1 max-w-6xl w-full mx-auto px-6 sm:px-10 py-6 grid grid-cols-1 lg:grid-cols-12 items-center gap-8">
          {/* Left Hero + Food Spread */}
          <div className="lg:col-span-7 flex flex-col justify-between space-y-6">
            <div className="space-y-4">
              <p className="text-[11px] font-semibold tracking-widest uppercase text-[#8B4513]">
                GOOD FOOD, YOUR WAY
              </p>
              <div className="relative inline-block">
                <h1 className="font-serif text-5xl sm:text-6xl font-bold tracking-tight text-[#2C1A0E] leading-[1.05]">
                  Crave it.
                  <br />
                  <span className="italic text-[#8B4513]">Order it.</span>
                </h1>
              </div>
              <p className="text-stone-600 text-sm sm:text-base max-w-md leading-relaxed">
                Chat, order and enjoy your favourite food with Twiggy — powered by AI.
              </p>

              {/* 3 Feature Badges */}
              <div className="grid grid-cols-3 gap-4 max-w-md pt-2">
                <div className="flex flex-col items-center text-center gap-1.5">
                  <div className="w-9 h-9 rounded-full bg-[#F2E4D4] text-[#8B4513] flex items-center justify-center">
                    <MessageSquare className="w-4 h-4" />
                  </div>
                  <span className="text-[11px] font-medium text-stone-600">Chat to Order</span>
                </div>
                <div className="flex flex-col items-center text-center gap-1.5 border-x border-stone-300/60 px-2">
                  <div className="w-9 h-9 rounded-full bg-[#F2E4D4] text-[#8B4513] flex items-center justify-center">
                    <Utensils className="w-4 h-4" />
                  </div>
                  <span className="text-[11px] font-medium text-stone-600">Multiple Restaurants</span>
                </div>
                <div className="flex flex-col items-center text-center gap-1.5">
                  <div className="w-9 h-9 rounded-full bg-[#F2E4D4] text-[#8B4513] flex items-center justify-center">
                    <Zap className="w-4 h-4" />
                  </div>
                  <span className="text-[11px] font-medium text-stone-600">Fast Delivery</span>
                </div>
              </div>

              {showOffers && (
                <div className="grid grid-cols-2 gap-2 text-xs bg-white/80 border border-[#E7CFAF] rounded-2xl p-3.5 text-stone-600 max-w-md">
                  <div><strong className="text-[#2C1A0E]">120 Restaurants</strong> · 6 cities</div>
                  <div><strong className="text-[#2C1A0E]">Code Guardrails</strong> · Diet & allergens</div>
                  <div><strong className="text-[#2C1A0E]">Genie AI Chat</strong> · Multi-turn + voice</div>
                  <div><strong className="text-[#2C1A0E]">Remote MCP</strong> · Streamable HTTP</div>
                </div>
              )}
            </div>

            <div className="pt-1">
              <img
                src="/hero-spread.jpg"
                alt="Burger, fries, pizza, and iced drink"
                className="w-full max-w-lg rounded-2xl object-cover shadow-md border border-[#E7CFAF]/70"
              />
            </div>
          </div>

          {/* Right: Welcome Back / Sign Up Card */}
          <div className="lg:col-span-5 w-full max-w-md mx-auto bg-white rounded-3xl shadow-xl border border-stone-200/80 p-7 sm:p-8">
            <div className="text-center mb-6">
              <h2 className="font-serif text-3xl font-bold text-[#2C1A0E]">
                {authMode === "login" ? "Welcome Back!" : "Create Account"}
              </h2>
              <p className="text-xs text-stone-500 mt-1">
                {authMode === "login"
                  ? "Sign in to continue your food journey"
                  : "Set your delivery & dietary guardrails"}
              </p>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-3.5">
              {authMode === "signup" && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1">Name</label>
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Priya Nair"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 bg-[#FAF6F0]/40 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B4513]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1">Contact Number</label>
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 bg-[#FAF6F0]/40 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B4513]"
                    />
                  </div>
                </div>
              )}

              {authMode === "signup" && (
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">Delivery Address</label>
                  <input
                    required
                    value={signupAddress}
                    onChange={(e) => setSignupAddress(e.target.value)}
                    placeholder="Flat 4B, 12th Main, Indiranagar"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 bg-[#FAF6F0]/40 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B4513]"
                  />
                </div>
              )}

              <div className="relative">
                <Mail className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email Address"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-stone-200 bg-[#FAF6F0]/40 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B4513]"
                />
              </div>

              <div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password"
                    className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-stone-200 bg-[#FAF6F0]/40 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B4513]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700"
                    title={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {authMode === "signup" && (
                  <div className="mt-2 space-y-1.5">
                    <div className="flex gap-1">
                      {passwordChecks.map((c, idx) => (
                        <div
                          key={c.label}
                          className={`h-1.5 flex-1 rounded-full transition ${
                            idx < passwordScore
                              ? passwordScore <= 2
                                ? "bg-red-500"
                                : passwordScore <= 4
                                  ? "bg-amber-500"
                                  : "bg-emerald-500"
                              : "bg-stone-200"
                          }`}
                        />
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                      {passwordChecks.map((c) => (
                        <span key={c.label} className={c.ok ? "text-emerald-700 font-medium" : "text-stone-400"}>
                          {c.ok ? "✓" : "○"} {c.label}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {authMode === "signup" && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-stone-200 text-sm bg-white"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1">Diet</label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as Diet)}
                      className="w-full px-3 py-2 rounded-xl border border-stone-200 text-sm bg-white"
                    >
                      <option value="veg">Veg Only</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Both (Veg & Non-Veg)</option>
                    </select>
                  </div>
                </div>
              )}

              {authMode === "login" && (
                <div className="flex items-center justify-between text-xs text-stone-500 pt-0.5">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" className="rounded border-stone-300 accent-[#8B4513]" />
                    Remember Me
                  </label>
                  <button
                    type="button"
                    onClick={() => setAuthError("Please create a new account or contact support to reset your password.")}
                    className="text-[#8B4513] font-medium hover:underline"
                  >
                    Forgot Password?
                  </button>
                </div>
              )}

              {authError && (
                <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                  {authError}
                </div>
              )}

              <button
                type="submit"
                disabled={authLoading}
                className="w-full py-3 rounded-full bg-[#8B4513] hover:bg-[#6F360E] text-white font-semibold text-sm shadow-md flex items-center justify-center gap-2 transition disabled:opacity-50"
              >
                <span>{authLoading ? "Please wait..." : authMode === "login" ? "Log In" : "Create Account"}</span>
                {!authLoading && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>

            <div className="mt-6 pt-4 border-t border-stone-100 text-center text-xs text-stone-500">
              {authMode === "login" ? (
                <>
                  Don&apos;t have an account?{" "}
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode("signup");
                      setAuthError(null);
                    }}
                    className="text-[#8B4513] font-semibold hover:underline inline-flex items-center gap-0.5"
                  >
                    Sign Up <ArrowRight className="w-3 h-3" />
                  </button>
                </>
              ) : (
                <>
                  Already have an account?{" "}
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode("login");
                      setAuthError(null);
                    }}
                    className="text-[#8B4513] font-semibold hover:underline inline-flex items-center gap-0.5"
                  >
                    Log In <ArrowRight className="w-3 h-3" />
                  </button>
                </>
              )}
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF6F0] text-stone-900">
      {/* Top Editorial Header */}
      <header className="max-w-6xl w-full mx-auto px-4 sm:px-6 h-14 border-b border-stone-200/80 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <span className="font-bold text-xl tracking-tight text-[#4A3222]">twiggy</span>
          <span className="hidden sm:inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full bg-[#EFE6D8] text-[#5C3D28] border border-[#DFCEB8]">
            <ShieldCheck className="w-3.5 h-3.5" />
            {user.diet === "nonveg" ? "VEG & NON-VEG" : user.diet.toUpperCase()} · {user.city}
            {user.allergens.length > 0 ? ` · No ${user.allergens.join(", ")}` : ""}
          </span>
          <div className="hidden md:flex items-center rounded-lg border border-stone-200 bg-white p-0.5 text-[11px] font-medium">
            {(
              [
                { id: "veg", label: "Veg" },
                { id: "nonveg", label: "Veg & Non-Veg" },
                { id: "jain", label: "Jain" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={async () => {
                  const res = await updateProfile({ diet: opt.id });
                  setUser(res.user);
                }}
                className={`px-2 py-1 rounded-md transition ${
                  user.diet === opt.id ? "bg-[#6F4E37] text-white" : "text-stone-600 hover:bg-stone-100"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden md:inline text-[11px] tracking-widest uppercase text-stone-500 font-medium">
            GENIE · YOUR FOOD ASSISTANT
          </span>
          <button
            onClick={() => setShowProfile(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-300/80 bg-white hover:bg-stone-100 text-xs font-medium text-stone-700"
          >
            <Settings className="w-3.5 h-3.5 text-[#6F4E37]" />
            Profile & MCP Token
          </button>
          <button
            onClick={handleLogout}
            className="p-1.5 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-200/60"
            title="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Editorial Hero Strip */}
      <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 pt-5 pb-4 shrink-0">
        <p className="text-[11px] font-semibold tracking-widest uppercase text-[#7C4D2B] mb-1">
          GOOD FOOD, YOUR WAY
        </p>
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-stone-900 leading-tight">
          What sounds <br className="hidden sm:inline" />
          <span className="italic font-serif font-semibold text-[#6F4E37]">good today?</span>
        </h1>
        <p className="text-xs sm:text-sm text-stone-500 mt-1.5">
          Tell Genie what you&apos;re craving. Your diet, allergies and budget are always part of the plan.
        </p>
      </div>

      {/* Main 2-card layout */}
      <div className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pb-6 flex flex-col lg:flex-row gap-5 min-h-0">
        {/* Left Card: Your conversation */}
        <main className="flex-1 flex flex-col min-w-0 bg-white rounded-2xl border border-stone-200/90 shadow-xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-stone-100 flex items-center justify-between shrink-0">
            <div>
              <div className="font-semibold text-sm text-stone-900">Your conversation</div>
              <div className="text-xs text-stone-400">Powered by Twiggy&apos;s verified menu</div>
            </div>
            <button
              type="button"
              onClick={() =>
                setMessages([
                  {
                    id: `welcome_${Date.now()}`,
                    role: "assistant",
                    content: `Hi **${user.name}**! Tell me what you'd like to eat, and I'll find something that fits your profile.`,
                  },
                ])
              }
              className="text-xs text-stone-500 hover:text-[#6F4E37] font-medium px-2.5 py-1 rounded-lg hover:bg-[#FAF6F0] transition"
            >
              New chat
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 max-h-[52vh] lg:max-h-[58vh]">
            {messages.map((m) => (
              <div key={m.id} className={`flex gap-3 ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                {m.role === "assistant" && (
                  <div className="w-8 h-8 rounded-full bg-[#EFE6D8] text-[#6F4E37] flex items-center justify-center shrink-0 mt-1">
                    <Bot className="w-4 h-4" />
                  </div>
                )}
                <div className={`max-w-xl space-y-2 ${m.role === "user" ? "items-end" : "items-start"}`}>
                  {/* Tool Call Trace */}
                  {m.tool_calls && m.tool_calls.length > 0 && (
                    <div className="bg-[#FAF6F0] border border-[#E6DACA] rounded-xl p-2.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setExpandedTraces((p) => ({ ...p, [m.id]: !p[m.id] }))}
                        className="flex items-center gap-1.5 font-medium text-[#5C3D28] hover:text-stone-900 w-full text-left"
                      >
                        {expandedTraces[m.id] ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        <span>MCP Tool Calls ({m.tool_calls.length})</span>
                        <span className="ml-auto text-stone-400">
                          {m.tool_calls.reduce((s, t) => s + t.duration_ms, 0)}ms
                        </span>
                      </button>
                      {expandedTraces[m.id] && (
                        <div className="mt-2 space-y-1.5 border-t border-[#E6DACA] pt-2">
                          {m.tool_calls.map((tc) => (
                            <div key={tc.id} className="flex items-start gap-2 font-mono text-[11px]">
                              <span className={`px-1.5 py-0.5 rounded ${tc.ok ? "bg-[#EFE6D8] text-[#5C3D28]" : "bg-red-50 text-red-700"}`}>
                                {tc.name}
                              </span>
                              <span className="text-stone-500 truncate flex-1">{tc.result_summary}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Message Bubble */}
                  <div
                    className={`rounded-2xl px-4 py-3 text-sm ${
                      m.role === "user"
                        ? "bg-[#6F4E37] text-white rounded-br-sm"
                        : "bg-[#F5EFE6] text-stone-800 rounded-bl-sm"
                    }`}
                  >
                    {formatMarkdownText(m.content)}
                  </div>

                  {/* Food Recommendation Cards */}
                  {m.recommendations && m.recommendations.length > 0 && !m.preview && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                      {m.recommendations.map((rec) => {
                        const dietLabel =
                          rec.veg_type === "veg"
                            ? rec.jain_friendly
                              ? "Veg · Jain"
                              : "Veg"
                            : rec.veg_type === "egg"
                              ? "Egg"
                              : "Non-Veg";
                        const dietStyle =
                          rec.veg_type === "veg"
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : rec.veg_type === "egg"
                              ? "bg-amber-50 text-amber-700 border-amber-200"
                              : "bg-red-50 text-red-700 border-red-200";
                        return (
                          <div
                            key={rec.dish_id}
                            className="bg-white border border-[#E6DACA] rounded-xl p-3 text-xs flex flex-col justify-between gap-2 shadow-xs"
                          >
                            <div className="space-y-1.5">
                              <div className="font-semibold text-stone-900 leading-snug">{rec.name}</div>
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[11px] text-stone-500 truncate">{rec.restaurant_name}</span>
                                <span className={`shrink-0 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${dietStyle}`}>
                                  {dietLabel}
                                </span>
                              </div>
                              <div className="flex items-center justify-between text-[11px] text-stone-600 pt-0.5">
                                <span className="font-bold text-[#4A3222]">₹{rec.price}</span>
                                <span>~{rec.eta_minutes}m · Spice {rec.spice_level}/5</span>
                              </div>
                              {rec.reason && <div className="text-[11px] text-[#7C4D2B] leading-snug">{rec.reason}</div>}
                            </div>
                            <button
                              type="button"
                              disabled={streaming}
                              onClick={async () => {
                                const r = await fetch("/api/cart/items", {
                                  method: "POST",
                                  headers: {
                                    "Content-Type": "application/json",
                                    Authorization: `Bearer ${token}`,
                                  },
                                  body: JSON.stringify({ dish_id: rec.dish_id, quantity: 1 }),
                                });
                                if (r.ok) {
                                  const data = (await r.json()) as { cart: CartSummary };
                                  setCart(data.cart);
                                }
                              }}
                              className="w-full py-1.5 rounded-lg bg-[#6F4E37] hover:bg-[#5A3E2B] text-white font-medium text-[11px] transition"
                            >
                              + Add to cart
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Actionable Confirmation Card */}
                  {m.preview && (
                    <div className="bg-[#FAF6F0] border border-[#DFCEB8] rounded-xl p-3 text-xs space-y-2">
                      <div className="flex items-center justify-between font-semibold text-[#4A3222]">
                        <span>Order Preview · ₹{m.preview.total}</span>
                        <span className="font-mono text-[11px] bg-white px-2 py-0.5 rounded border border-[#DFCEB8]">
                          {m.preview.confirmation_id}
                        </span>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={streaming}
                          onClick={() =>
                            sendMessage(m.preview?.requires_high_value_confirm ? "confirm high value" : "yes")
                          }
                          className="px-3.5 py-1.5 rounded-lg bg-[#6F4E37] hover:bg-[#5A3E2B] text-white font-semibold transition"
                        >
                          {m.preview.requires_high_value_confirm ? "Confirm High-Value Order (> ₹2,000)" : "Confirm & Place Order"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                {m.role === "user" && (
                  <div className="w-8 h-8 rounded-full bg-[#EFE6D8] text-[#5C3D28] flex items-center justify-center shrink-0 mt-1">
                    <User className="w-4 h-4" />
                  </div>
                )}
              </div>
            ))}

            {/* Live streaming tool call progress */}
            {streaming && (
              <div className="flex gap-3">
                <div className="w-8 h-8 rounded-full bg-[#EFE6D8] text-[#6F4E37] flex items-center justify-center shrink-0">
                  <Bot className="w-4 h-4 animate-pulse" />
                </div>
                <div className="bg-[#FAF6F0] border border-[#E6DACA] rounded-xl px-4 py-3 text-xs space-y-1.5 min-w-[240px]">
                  <div className="font-medium text-[#5C3D28]">Genie is working...</div>
                  {activeTools.map((t) => (
                    <div key={t.id} className="flex items-center gap-2 font-mono text-[11px]">
                      <span className={`w-2 h-2 rounded-full ${t.done ? (t.ok ? "bg-[#6F4E37]" : "bg-red-500") : "bg-amber-600 animate-ping"}`} />
                      <span className="font-semibold">{t.name}</span>
                      {t.summary && <span className="text-stone-500 truncate">{t.summary}</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Quick prompts + Input bar */}
          <div className="border-t border-stone-100 bg-white p-3 sm:p-4 space-y-2.5 shrink-0">
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {QUICK_PROMPTS.map((qp) => (
                <button
                  key={qp}
                  type="button"
                  disabled={streaming}
                  onClick={() => sendMessage(qp)}
                  className="shrink-0 text-xs px-3 py-1 rounded-full bg-[#FAF6F0] hover:bg-[#EFE6D8] hover:text-[#4A3222] border border-[#E6DACA] text-stone-600 transition"
                >
                  {qp}
                </button>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage();
              }}
              className="flex items-center gap-2"
            >
              <button
                type="button"
                onClick={toggleVoiceInput}
                title="Voice input"
                className={`p-2.5 rounded-xl border transition ${
                  listening ? "bg-red-50 border-red-300 text-red-600" : "border-stone-200 text-stone-500 hover:bg-[#FAF6F0]"
                }`}
              >
                {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask Genie: 'spicy veg under 300 in 30 mins, no peanuts'..."
                className="flex-1 px-4 py-2.5 rounded-xl border border-stone-200 bg-[#FAF6F0]/60 text-sm focus:outline-none focus:ring-2 focus:ring-[#6F4E37]"
              />
              <button
                type="submit"
                disabled={streaming || !input.trim()}
                className="px-4 py-2.5 rounded-xl bg-[#6F4E37] hover:bg-[#5A3E2B] text-white font-medium text-sm flex items-center gap-1.5 disabled:opacity-50 transition"
              >
                <Send className="w-4 h-4" />
                Send
              </button>
            </form>
          </div>
        </main>

        {/* Right Card: Your cart & Live Order Tracker */}
        <aside className="w-full lg:w-96 bg-white rounded-2xl border border-stone-200/90 shadow-xs flex flex-col overflow-hidden shrink-0">
          {/* Live Cart */}
          <div className="p-5 border-b border-stone-100">
            <div className="flex items-center justify-between mb-3">
              <div>
                <div className="font-semibold text-sm text-stone-900">Your cart</div>
                <div className="text-xs text-stone-400">Your picks, in one place</div>
              </div>
              <div className="flex items-center gap-2">
                {cart && cart.items.length > 0 && (
                  <button
                    onClick={async () => {
                      const res = await clearCartApi();
                      setCart(res.cart);
                    }}
                    className="text-xs text-stone-400 hover:text-red-600 flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Clear
                  </button>
                )}
                <div className="w-8 h-8 rounded-full bg-[#F5EFE6] text-[#6F4E37] flex items-center justify-center">
                  <ShoppingBag className="w-4 h-4" />
                </div>
              </div>
            </div>

            {!cart || cart.items.length === 0 ? (
              <div className="py-10 text-center">
                <div className="font-serif font-semibold text-base text-stone-700">Your cart is waiting</div>
                <div className="text-xs text-stone-400 mt-1">Add something delicious in chat.</div>
              </div>
            ) : (
              <div className="space-y-3">
                {cart.items.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-2 text-xs pb-2.5 border-b border-stone-100">
                    <div className="min-w-0">
                      <div className="font-semibold text-stone-800 truncate">{item.dish_name}</div>
                      <div className="text-stone-400 truncate">{item.restaurant_name}</div>
                      <div className="text-stone-500 mt-0.5">₹{item.unit_price} each</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={async () => {
                          const r = await updateCartQty(item.dish_id, item.quantity - 1);
                          setCart(r.cart);
                        }}
                        className="w-6 h-6 rounded border border-stone-200 hover:bg-[#FAF6F0] font-bold"
                      >
                        -
                      </button>
                      <span className="w-5 text-center font-medium">{item.quantity}</span>
                      <button
                        onClick={async () => {
                          const r = await updateCartQty(item.dish_id, item.quantity + 1);
                          setCart(r.cart);
                        }}
                        className="w-6 h-6 rounded border border-stone-200 hover:bg-[#FAF6F0] font-bold"
                      >
                        +
                      </button>
                    </div>
                  </div>
                ))}

                <div className="text-xs space-y-1 pt-1 text-stone-600">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span>₹{cart.subtotal}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Delivery fee</span>
                    <span>₹{cart.delivery_fee}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Taxes (5%)</span>
                    <span>₹{cart.taxes}</span>
                  </div>
                  <div className="flex justify-between font-bold text-stone-900 text-sm pt-1 border-t border-stone-200">
                    <span>Total</span>
                    <span>₹{cart.total}</span>
                  </div>
                  <div className="flex items-center gap-1 text-[11px] text-stone-500 pt-1">
                    <Clock className="w-3.5 h-3.5" /> ETA ~{cart.eta_minutes} mins · {cart.delivery_address}
                  </div>
                  {cart.requires_high_value_confirm && (
                    <div className="flex items-center gap-1.5 text-[11px] text-amber-800 bg-[#FAF6F0] border border-[#DFCEB8] rounded-lg p-2 mt-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[#6F4E37]" />
                      Above ₹2,000 — requires second confirmation
                    </div>
                  )}
                </div>

                <button
                  onClick={() => sendMessage("checkout")}
                  disabled={streaming}
                  className="w-full py-2.5 rounded-xl bg-[#6F4E37] hover:bg-[#5A3E2B] text-white font-semibold text-xs transition"
                >
                  Preview & Confirm Order
                </button>
              </div>
            )}
          </div>

          {/* Live Orders */}
          <div className="p-5 flex-1 overflow-y-auto">
            <div className="flex items-center gap-2 font-semibold text-stone-900 text-sm mb-3">
              <Utensils className="w-4 h-4 text-[#6F4E37]" />
              Live Orders ({orders.length})
            </div>
            {orders.length === 0 ? (
              <p className="text-xs text-stone-400">No orders placed yet.</p>
            ) : (
              <div className="space-y-3">
                {orders.map((ord) => {
                  const stepIdx = ORDER_STEPS.indexOf(ord.status);
                  return (
                    <div key={ord.id} className="border border-stone-200 rounded-xl p-3 text-xs space-y-2 bg-[#FAF6F0]/60">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-stone-800">{ord.id}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            ord.status === "DELIVERED"
                              ? "bg-emerald-100 text-emerald-800"
                              : ord.status === "CANCELLED"
                                ? "bg-red-100 text-red-700"
                                : "bg-[#EFE6D8] text-[#5C3D28]"
                          }`}
                        >
                          {ord.status}
                        </span>
                      </div>
                      <div className="text-stone-600">
                        {ord.items.map((i) => `${i.quantity}× ${i.dish_name}`).join(", ")} · <strong>₹{ord.total}</strong>
                      </div>
                      {ord.status !== "CANCELLED" && (
                        <div className="flex items-center gap-1 pt-1">
                          {ORDER_STEPS.map((st, idx) => (
                            <div
                              key={st}
                              title={st}
                              className={`h-1.5 flex-1 rounded-full ${
                                idx <= stepIdx ? "bg-[#6F4E37]" : "bg-stone-200"
                              }`}
                            />
                          ))}
                        </div>
                      )}
                      {["PLACED", "ACCEPTED", "PREPARING"].includes(ord.status) && (
                        <button
                          onClick={async () => {
                            const r = await cancelOrderApi(ord.id);
                            setOrders((prev) => prev.map((o) => (o.id === ord.id ? r.order : o)));
                          }}
                          className="text-[11px] text-red-600 hover:underline"
                        >
                          Cancel order
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Profile & MCP Token Modal */}
      {showProfile && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-lg text-stone-900">Profile & Safety Guardrails</h2>
              <button onClick={() => setShowProfile(false)} className="p-1 rounded-lg hover:bg-stone-100">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">Name</label>
                  <input
                    value={user.name}
                    onChange={(e) => setUser({ ...user, name: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">Contact Number</label>
                  <input
                    type="tel"
                    value={user.phone || ""}
                    onChange={(e) => setUser({ ...user, phone: e.target.value })}
                    placeholder="+91 98765 43210"
                    className="w-full px-3 py-2 rounded-lg border border-stone-300"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">City</label>
                  <select
                    value={user.city}
                    onChange={(e) => setUser({ ...user, city: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 bg-white"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">Diet</label>
                  <select
                    value={user.diet}
                    onChange={(e) => setUser({ ...user, diet: e.target.value as Diet })}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 bg-white"
                  >
                    <option value="veg">Veg Only</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Both (Veg & Non-Veg)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-600 mb-1">Delivery Address</label>
                <input
                  value={user.address}
                  onChange={(e) => setUser({ ...user, address: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-600 mb-1">Default Budget (₹)</label>
                <input
                  type="number"
                  value={user.budget}
                  onChange={(e) => setUser({ ...user, budget: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-600 mb-1.5">Allergens (hard-blocked in code)</label>
                <div className="flex flex-wrap gap-1.5">
                  {ALLERGENS.map((al) => {
                    const active = user.allergens.includes(al);
                    return (
                      <button
                        type="button"
                        key={al}
                        onClick={() =>
                          setUser({
                            ...user,
                            allergens: active ? user.allergens.filter((x) => x !== al) : [...user.allergens, al],
                          })
                        }
                        className={`px-2.5 py-1 rounded-full text-xs border transition ${
                          active
                            ? "bg-red-50 border-red-300 text-red-700 font-semibold"
                            : "bg-stone-50 border-stone-200 text-stone-600"
                        }`}
                      >
                        {al}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="bg-stone-50 border border-stone-200 rounded-xl p-3 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-stone-700">
                  <span>MCP Bearer Token (for Claude / Cursor / MCP Inspector)</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(token);
                      setCopiedMcp(true);
                      setTimeout(() => setCopiedMcp(false), 2000);
                    }}
                    className="flex items-center gap-1 text-orange-600 hover:underline"
                  >
                    {copiedMcp ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedMcp ? "Copied" : "Copy"}
                  </button>
                </div>
                <div className="font-mono text-[11px] text-stone-500 break-all line-clamp-2">{token}</div>
              </div>

              <button
                type="submit"
                className="w-full py-2.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white font-semibold"
              >
                Save Guardrails & Profile
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
