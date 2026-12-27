import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowUp, BadgeCheck, Bot, Check, ChevronDown, CircleHelp, Clock3, Compass, Leaf, LoaderCircle,
  MapPin, MessageSquare, Minus, Plus, Send, ShieldCheck, ShoppingBag, Sparkles, Utensils, X,
} from "lucide-react";

const API = import.meta.env.VITE_API_URL || "http://localhost:3001";
type Profile = { diet: string; allergens: string[]; city: string; budget: number };
type Dish = { id: string; restaurant_id: string; name: string; price: number; spice_level: number; rating: number; allergens: string[] };
type Cart = { restaurant: { name: string } | null; items: Array<{ dishId: string; quantity: number; dish: Dish; lineTotal: number }>; subtotal: number; deliveryFee: number; total: number; etaMinutes: number };
type Order = { id: string; status: string; total: number; etaMinutes: number; items: Array<{ name: string; quantity: number }> };
type Message = { role: "assistant" | "user"; text: string; calls?: Array<{ name: string; result: unknown }>; order?: Order; mode?: string };

class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...init.headers },
  });
  return readResponse<T>(response);
}

async function readResponse<T>(response: Response): Promise<T> {
  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    if (!response.ok) throw new ApiError(`Request failed with HTTP ${response.status}`, response.status);
    throw new Error("The server returned an invalid response");
  }
  if (!response.ok) {
    const message = body && typeof body === "object" && "error" in body && typeof body.error === "string"
      ? body.error
      : `Request failed with HTTP ${response.status}`;
    throw new ApiError(message, response.status);
  }
  return body as T;
}

function logApiFailure(operation: string, reason: unknown): void {
  const status = reason instanceof ApiError ? reason.status : undefined;
  const message = reason instanceof ApiError && reason.status >= 500
    ? "The API returned a server error"
    : reason instanceof Error ? reason.message : "Unknown error";
  console.error("Twiggy Genie API request failed", {
    operation,
    status,
    errorType: reason instanceof Error ? reason.name : "UnknownError",
    message,
  });
}

function apiFailureMessage(operation: string, reason: unknown): string {
  if (reason instanceof ApiError) {
    return reason.status >= 500
      ? `The API returned HTTP ${reason.status} while ${operation}. Please retry shortly.`
      : `The API rejected ${operation} (HTTP ${reason.status}): ${reason.message}`;
  }
  return `Could not reach the API while ${operation}. Check your network or browser CORS settings, then retry.`;
}

export default function App() {
  const [token, setToken] = useState(localStorage.getItem("twiggy-token") ?? "");
  const [profile, setProfile] = useState<Profile>({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
  const [cart, setCart] = useState<Cart | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [bootstrapFailed, setBootstrapFailed] = useState(false);
  const [bootstrapAttempt, setBootstrapAttempt] = useState(0);
  const [checkout, setCheckout] = useState<{ confirmationId: string; expiresAt: string; preview: Cart } | null>(null);
  const [placing, setPlacing] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showMobileCart, setShowMobileCart] = useState(false);
  const [allergenInput, setAllergenInput] = useState("");
  const [history, setHistory] = useState<Array<{ role: "user" | "model"; text: string }>>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async (activeToken: string) => {
    const [user, currentCart] = await Promise.all([
      request<Profile>("/api/profile", activeToken), request<Cart>("/api/cart", activeToken),
    ]);
    setProfile(user);
    setCart(currentCart);
  }, []);

  useEffect(() => {
    if (!token) {
      fetch(`${API}/api/eval/token`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 }),
      }).then(response => readResponse<{ token: string }>(response)).then(result => {
        if (!result.token) throw new Error("The token response did not include a token");
        localStorage.setItem("twiggy-token", result.token);
        setBootstrapFailed(false);
        setToken(result.token);
      }).catch(reason => {
        logApiFailure("create guest session", reason);
        setBootstrapFailed(true);
        setError(apiFailureMessage("creating a guest session", reason));
      });
      return;
    }
    refresh(token).then(() => {
      setBootstrapFailed(false);
    }).catch(reason => {
      logApiFailure("load profile and cart", reason);
      if (reason instanceof ApiError && reason.status === 401) {
        localStorage.removeItem("twiggy-token");
        setToken("");
        setBootstrapFailed(false);
        return;
      }
      setBootstrapFailed(true);
      setError(apiFailureMessage("loading your profile and cart", reason));
    });
  }, [token, refresh, bootstrapAttempt]);

  useEffect(() => {
    if (!token) return;
    const syncCart = () => {
      if (document.visibilityState !== "visible") return;
      request<Cart>("/api/cart", token).then(setCart).catch(reason => {
        if (reason instanceof ApiError && reason.status === 401) {
          const storedToken = localStorage.getItem("twiggy-token");
          if (storedToken && storedToken !== token) setToken(storedToken);
          else {
            localStorage.removeItem("twiggy-token");
            setToken("");
          }
          setError("");
          return;
        }
        setError(reason instanceof Error ? reason.message : "Unable to refresh cart");
      });
    };
    const interval = window.setInterval(syncCart, 2500);
    window.addEventListener("focus", syncCart);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", syncCart);
    };
  }, [token]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setMessages([]);
        setHistory([]);
      }
      if (event.key === "Escape") {
        setShowHelp(false);
        setShowMobileCart(false);
        setShowProfile(false);
        setCheckout(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" }); }, [messages, loading]);

  async function sendMessage(text: string) {
    if (!text.trim() || !token || loading) return;
    const nextMessages: Message[] = [...messages, { role: "user", text }];
    setMessages(nextMessages);
    setInput("");
    setError("");
    setLoading(true);
    try {
      setMessages([...nextMessages, { role: "assistant", text: "", calls: [] }]);
      const response = await fetch(`${API}/api/assistant/chat/stream`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: text, history }),
      });
      if (!response.ok) await readResponse<never>(response);
      if (!response.body) throw new Error("The server did not open a response stream");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let reply = "";
      let responseMode = "";
      const calls: NonNullable<Message["calls"]> = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";
        for (const event of events) {
          const separator = event.indexOf("\n");
          if (separator < 0) continue;
          const name = event.slice(0, separator).replace("event: ", "").trim();
          const data = JSON.parse(event.slice(separator + 1).replace(/^data: /, "")) as { text?: string; name?: string; result?: unknown; mode?: string };
          if (name === "tool") {
            calls.push({ name: data.name ?? "tool", result: data.result });
            setMessages([...nextMessages, { role: "assistant", text: reply, calls: [...calls] }]);
          } else if (name === "token" && data.text) {
            reply += data.text;
            setMessages([...nextMessages, { role: "assistant", text: reply, calls: [...calls] }]);
          } else if (name === "done") {
            responseMode = data.mode ?? "";
          }
        }
      }
      setMessages([...nextMessages, { role: "assistant", text: reply, calls, mode: responseMode }]);
      setHistory([...history, { role: "user" as const, text }, { role: "model" as const, text: reply }].slice(-12));
      await refresh(token);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to send message"); }
    finally { setLoading(false); }
  }

  async function onSend(event: FormEvent) {
    event.preventDefault();
    await sendMessage(input);
  }

  async function quantity(dishId: string, amount: number) {
    if (!token || !cart) return;
    try {
      setCart(await request<Cart>(`/api/cart/items/${dishId}`, token, { method: "PATCH", body: JSON.stringify({ quantity: amount }) }));
      setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to update cart"); }
  }

  async function addDish(dishId: string) {
    if (!token) return;
    try {
      const quantity = (cart?.items.find(item => item.dishId === dishId)?.quantity ?? 0) + 1;
      setCart(await request<Cart>("/api/cart/items", token, { method: "POST", body: JSON.stringify({ dishId, quantity }) }));
      setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to add this dish"); }
  }

  async function preview() {
    if (!token) return;
    try {
      const result = await request<typeof checkout>("/api/orders/preview", token, { method: "POST", body: JSON.stringify({}) });
      if (result) setCheckout(result);
      setError("");
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Unable to preview order";
      if (message.includes("Additional explicit confirmation") && window.confirm("This order is over ₹2,000. Do you explicitly want to continue to review it?")) {
        try {
          const result = await request<typeof checkout>("/api/orders/preview", token, { method: "POST", body: JSON.stringify({ highBudgetConfirmed: true }) });
          if (result) setCheckout(result);
          setError("");
          return;
        } catch (retryError) { setError(retryError instanceof Error ? retryError.message : "Unable to preview order"); return; }
      }
      setError(message);
    }
  }

  async function confirmOrder() {
    if (!token || !checkout) return;
    setPlacing(true);
    try {
      if (checkout.preview.total > 2000) {
        await request(`/api/confirmations/${checkout.confirmationId}/approve-budget`, token, { method: "POST", body: "{}" });
      }
      await request(`/api/confirmations/${checkout.confirmationId}/approve`, token, { method: "POST", body: "{}" });
      const order = await request<Order>("/api/orders", token, { method: "POST", body: JSON.stringify({ confirmationId: checkout.confirmationId }) });
      setMessages(current => [...current, { role: "assistant", text: `Your order ${order.id} is confirmed. Estimated arrival: ${order.etaMinutes} minutes.`, order }]);
      setCheckout(null);
      await refresh(token);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Order could not be placed"); }
    finally { setPlacing(false); }
  }

  async function saveProfile() {
    if (!token) return;
    try {
      const updated = await request<Profile>("/api/profile", token, { method: "PATCH", body: JSON.stringify(profile) });
      setProfile(updated);
      setShowProfile(false);
      await refresh(token);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to update profile"); }
  }

  return (
    <main className="app-shell">
      <aside className="left-rail">
        <a className="brand" href="/"><span className="brand-mark"><Sparkles size={19} /></span><span>Twiggy<span className="brand-light">Genie</span></span></a>
        <button className="new-chat" onClick={() => { setMessages([]); setHistory([]); }}><Plus size={17} /> New chat <span>⌘ K</span></button>
        <div className="rail-label">YOUR SPACE</div>
        <div className="rail-link active" aria-current="page"><MessageSquare size={17} /> Genie chat</div>
        <button className="rail-link" onClick={() => void sendMessage("Show my cart")}><ShoppingBag size={17} /> Your cart{cart?.items.length ? <b className="rail-count">{cart.items.reduce((n, item) => n + item.quantity, 0)}</b> : null}</button>
        <button className="rail-link" onClick={() => void sendMessage("Track my order")}><Compass size={17} /> Track an order</button>
        <div className="rail-divider" />
        <div className="rail-label">RECENT</div>
        <button className="recent-link" onClick={() => void sendMessage("Find something delicious for me")}><span className="recent-dot" /> Dinner ideas</button>
        <div className="rail-bottom">
          <div className="profile-card" onClick={() => setShowProfile(true)} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setShowProfile(true); } }} role="button" tabIndex={0}>
            <div className="avatar">G</div><div className="profile-name"><strong>Guest diner</strong><small><MapPin size={11} /> {profile.city}</small></div><ChevronDown size={15} />
          </div>
          <div className="privacy-note"><ShieldCheck size={14} /> Your dietary needs stay protected</div>
        </div>
      </aside>

      <section className="chat-column">
        <header className="topbar">
          <div className="mobile-brand"><Sparkles size={17} /> Twiggy Genie</div>
          <div className="secure-pill"><span /> Personal Genie <ChevronDown size={13} /></div>
          <button className="mobile-cart-toggle" aria-label={showMobileCart ? "Close cart" : "Open cart"} aria-expanded={showMobileCart} onClick={() => setShowMobileCart(value => !value)}>
            <ShoppingBag size={17} />{cart?.items.length ? <span>{cart.items.reduce((total, item) => total + item.quantity, 0)}</span> : null}
          </button>
          <button className="help-button" title="Help" aria-label="Help" onClick={() => setShowHelp(true)}><CircleHelp size={19} /></button>
        </header>
        <div className="conversation" ref={scrollRef}>
          {messages.length === 0 ? <div className="welcome">
            <div className="welcome-icon"><Sparkles size={23} /></div>
            <p className="eyebrow">YOUR FOOD, THOUGHTFULLY FOUND</p>
            <h1>Cravings, meet<br /><em>your Genie.</em></h1>
            <p className="welcome-copy">Tell me what sounds good. I’ll find lovely local food that fits your taste, your plans, and your table.</p>
            <div className="suggestions">
              <button onClick={() => void sendMessage("Find me a delicious vegetarian dinner in Bengaluru") }><Leaf size={16} /><span><b>Something fresh</b><small>Vegetarian favourites nearby</small></span><ArrowUp size={14} /></button>
              <button onClick={() => void sendMessage("Order spicy vegetarian food under ₹300, no peanuts") }><Sparkles size={16} /><span><b>Surprise me</b><small>A little spice, under ₹300</small></span><ArrowUp size={14} /></button>
              <button onClick={() => void sendMessage("Show restaurants with South Indian food") }><Utensils size={16} /><span><b>Explore a cuisine</b><small>Find a new favourite</small></span><ArrowUp size={14} /></button>
            </div>
            <div className="welcome-foot"><ShieldCheck size={14} /> Always mindful of your dietary preferences</div>
          </div> : <div className="message-list">
            {messages.map((message, index) => <article className={`message ${message.role}`} key={index}>
              {message.role === "assistant" && <div className="message-avatar"><Sparkles size={14} /></div>}
              <div className="message-content">
                <div className="message-meta">{message.role === "assistant" ? "GENIE" : "YOU"} <span>{message.role === "assistant" ? `· ${message.mode === "deterministic" ? "deterministic fallback" : "just now"}` : ""}</span></div>
                <div className="message-bubble">{message.text}</div>
                {message.calls?.map((call, callIndex) => <details className="tool-trace" key={callIndex}>
                  <summary><span className="trace-check"><Check size={10} /></span> {call.name.replaceAll("_", " ")} <span className="trace-done">Completed</span></summary>
                  <pre>{JSON.stringify(call.result, null, 2)}</pre>
                </details>)}
                {message.calls?.length ? <RecommendationCards calls={message.calls} onAdd={dishId => void addDish(dishId)} /> : null}
                {message.order && <OrderStatus order={message.order} />}
              </div>
            </article>)}
            {loading && <div className="message assistant"><div className="message-avatar"><Sparkles size={14} /></div><div className="message-content"><div className="message-meta">GENIE</div><div className="typing"><i /><i /><i /> Finding something lovely…</div></div></div>}
          </div>}
        </div>
        {error && <div className="error-toast"><span>{error}</span>{bootstrapFailed && <button className="error-retry" onClick={() => { setError(""); setBootstrapAttempt(attempt => attempt + 1); }}>Retry</button>}<button aria-label="Dismiss error" onClick={() => setError("")}><X size={15} /></button></div>}
        <div className="composer-wrap">
          {cart?.items.length ? <div className="cart-ready"><span><ShoppingBag size={14} /> {cart.items.reduce((n, item) => n + item.quantity, 0)} items in your cart</span><button onClick={() => void preview()}>Review &amp; checkout <ArrowUp size={13} /></button></div> : null}
          <form className="composer" onSubmit={onSend}>
            <textarea value={input} onChange={event => setInput(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void sendMessage(input); } }} placeholder="Tell your Genie what you’re craving…" rows={1} />
            <button className={`send-button ${input.trim() ? "ready" : ""}`} disabled={!input.trim() || loading} aria-label="Send message">{loading ? <LoaderCircle className="spin" size={17} /> : <Send size={16} />}</button>
          </form>
          <div className="composer-disclaimer">Genie can make mistakes. Always check your order details.</div>
        </div>
      </section>

      <aside className={`right-rail${showMobileCart ? " mobile-open" : ""}`}>
        <div className="cart-heading"><div><span className="panel-kicker">YOUR ORDER</span><h2>Cart <span>{cart?.items.reduce((n, item) => n + item.quantity, 0) ?? 0}</span></h2></div><button className="icon-button" title="Clear cart" onClick={() => void request<Cart>("/api/cart", token, { method: "DELETE", body: "{}" }).then(setCart).catch(reason => setError(reason.message))}><X size={16} /></button></div>
        {cart?.items.length ? <>
          <div className="restaurant-chip"><div className="restaurant-thumb"><Utensils size={16} /></div><div><strong>{cart.restaurant?.name ?? "Restaurant"}</strong><small><Clock3 size={12} /> {cart.etaMinutes} min delivery</small></div><BadgeCheck size={17} className="verified" /></div>
          <div className="cart-items">{cart.items.map(item => <div className="cart-item" key={item.dishId}>
            <div className="dish-icon"><Utensils size={15} /></div><div className="dish-info"><strong>{item.dish.name}</strong><small>₹{item.dish.price} each</small></div>
            <div className="quantity-control"><button aria-label="Remove one" onClick={() => void quantity(item.dishId, item.quantity - 1)}><Minus size={12} /></button><span>{item.quantity}</span><button aria-label="Add one" onClick={() => void quantity(item.dishId, item.quantity + 1)}><Plus size={12} /></button></div>
          </div>)}</div>
          <div className="cart-footer"><div className="price-row"><span>Subtotal</span><span>₹{cart.subtotal}</span></div><div className="price-row"><span>Delivery</span><span>₹{cart.deliveryFee}</span></div><div className="price-row total"><span>Total</span><strong>₹{cart.total}</strong></div><div className="budget-meter"><div><span>YOUR BUDGET</span><strong>₹{cart.total} <small>of ₹{profile.budget}</small></strong></div><div className="meter-track"><i style={{ width: `${Math.min(100, cart.total / profile.budget * 100)}%` }} /></div></div><button className="checkout-button" onClick={() => void preview()}>Preview order <ArrowUp size={16} /></button><div className="checkout-safe"><ShieldCheck size={13} /> You’ll confirm before we place anything</div></div>
        </> : <div className="empty-cart"><div className="empty-illustration"><ShoppingBag size={22} /></div><h3>A little room for lovely.</h3><p>Your cart is waiting for something delicious. Ask your Genie for a recommendation to get started.</p><button onClick={() => void sendMessage("Recommend a vegetarian meal in my budget")}>Find me a meal <ArrowUp size={13} /></button></div>}
        <div className="diet-card"><div className="diet-icon"><Leaf size={15} /></div><div><strong>Your preferences</strong><p>{profile.diet} · {profile.allergens.length ? `Avoids ${profile.allergens.join(", ")}` : "No allergens added"}</p></div><button onClick={() => setShowProfile(true)}>Edit</button></div>
        <div className="right-privacy"><ShieldCheck size={14} /> Every dish is checked against your preferences.</div>
      </aside>

      {showProfile && <div className="modal-backdrop" onClick={() => setShowProfile(false)}><section className="profile-modal" onClick={event => event.stopPropagation()}>
        <div className="modal-heading"><div><span className="panel-kicker">MAKE IT YOURS</span><h2>Your food profile</h2></div><button className="icon-button" onClick={() => setShowProfile(false)}><X size={16} /></button></div>
        <label>Dietary preference<select value={profile.diet} onChange={event => setProfile({ ...profile, diet: event.target.value })}><option value="veg">Vegetarian</option><option value="jain">Jain</option><option value="eggetarian">Eggetarian</option><option value="nonveg">Non-vegetarian</option></select></label>
        <label>City<input value={profile.city} onChange={event => setProfile({ ...profile, city: event.target.value })} /></label>
        <label>Default budget (₹)<input type="number" min="1" value={profile.budget} onChange={event => setProfile({ ...profile, budget: Number(event.target.value) })} /></label>
        <label>Allergies / ingredients to avoid<div className="allergen-entry"><input value={allergenInput} onChange={event => setAllergenInput(event.target.value)} placeholder="e.g. peanuts" onKeyDown={event => { if (event.key === "Enter" && allergenInput.trim()) { event.preventDefault(); setProfile({ ...profile, allergens: [...new Set([...profile.allergens, allergenInput.trim().toLowerCase()])] }); setAllergenInput(""); } }} /><button onClick={() => { if (allergenInput.trim()) setProfile({ ...profile, allergens: [...new Set([...profile.allergens, allergenInput.trim().toLowerCase()])] }); setAllergenInput(""); }}>Add</button></div></label>
        <div className="allergen-list">{profile.allergens.map(allergen => <button key={allergen} onClick={() => setProfile({ ...profile, allergens: profile.allergens.filter(item => item !== allergen) })}>{allergen}<X size={12} /></button>)}</div>
        <button className="checkout-button save-profile" onClick={() => void saveProfile()}>Save preferences <Check size={16} /></button>
      </section></div>}

      {showHelp && <div className="modal-backdrop" onClick={() => setShowHelp(false)}><section className="profile-modal help-modal" role="dialog" aria-modal="true" aria-labelledby="help-title" onClick={event => event.stopPropagation()}>
        <div className="modal-heading"><div><span className="panel-kicker">A QUICK GUIDE</span><h2 id="help-title">How Twiggy Genie works</h2></div><button className="icon-button" aria-label="Close help" onClick={() => setShowHelp(false)}><X size={16} /></button></div>
        <p>Tell Genie what you want to eat, where, and your budget. Your dietary preferences and allergens are checked against every recommendation and cart addition.</p>
        <p>Review your cart before checkout. Genie will not place an order until you explicitly approve the final preview.</p>
        <button className="checkout-button" onClick={() => setShowHelp(false)}>Got it</button>
      </section></div>}

      {checkout && <div className="modal-backdrop" onClick={() => setCheckout(null)}><section className="checkout-modal" onClick={event => event.stopPropagation()}>
        <div className="modal-heading"><div><span className="panel-kicker">ALMOST THERE</span><h2>Review your order</h2></div><button className="icon-button" onClick={() => setCheckout(null)}><X size={16} /></button></div>
        <div className="confirm-restaurant"><Utensils size={16} /> {checkout.preview.restaurant?.name} <span><Clock3 size={13} /> {checkout.preview.etaMinutes} min</span></div>
        {checkout.preview.items.map(item => <div className="confirm-item" key={item.dishId}><span>{item.quantity} × {item.dish.name}</span><strong>₹{item.lineTotal}</strong></div>)}
        <div className="price-row"><span>Subtotal + delivery</span><strong>₹{checkout.preview.total}</strong></div>
        <div className="confirmation-note"><ShieldCheck size={17} /><span><strong>{checkout.preview.total > 2000 ? "This order needs your explicit high-value approval." : "Nothing happens until you say yes."}</strong><br />This preview expires in five minutes. Only use the button below when you’re happy with everything.</span></div>
        <button className="checkout-button" disabled={placing} onClick={() => void confirmOrder()}>{placing ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />} Yes, place my order <span>₹{checkout.preview.total}</span></button>
        <button className="cancel-checkout" onClick={() => setCheckout(null)}>Not yet, go back</button>
      </section></div>}
    </main>
  );
}

function RecommendationCards({ calls, onAdd }: { calls: NonNullable<Message["calls"]>; onAdd: (dishId: string) => void }) {
  const restaurants = calls.find(call => call.name === "search_restaurants")?.result;
  const menuResults = calls.filter(call => call.name === "get_menu").flatMap(call => Array.isArray(call.result) ? call.result : []);
  const dishes = Array.from(new Map(menuResults.map((dish: Dish) => [dish.id, dish])).values()).slice(0, 3) as Dish[];
  const restaurantList = Array.isArray(restaurants) ? restaurants as Array<{ id: string; name: string; cuisine: string; rating: number; etaMinutes: number; is_open: boolean }> : [];
  if (!restaurantList.length && !dishes.length) return null;
  return <div className="recommendation-cards">
    {restaurantList.slice(0, 3).map(restaurant => <div className="restaurant-result" key={restaurant.id}>
      <span className="result-icon"><Utensils size={14} /></span><span><strong>{restaurant.name}</strong><small>{restaurant.cuisine} · ★ {restaurant.rating} · {restaurant.etaMinutes} min</small></span>
      <span className={restaurant.is_open ? "open-label" : "closed-label"}>{restaurant.is_open ? "Open" : "Closed"}</span>
    </div>)}
    {dishes.map(dish => <div className="dish-result" key={dish.id}>
      <span className="dish-result-icon"><Leaf size={14} /></span><span><strong>{dish.name}</strong><small>₹{dish.price} · {dish.spice_level}/5 spice · ★ {dish.rating}</small></span>
      <button onClick={() => onAdd(dish.id)} aria-label={`Add ${dish.name} to cart`}><Plus size={14} /></button>
    </div>)}
  </div>;
}

function OrderStatus({ order }: { order: Order }) {
  const stages = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
  const current = Math.max(stages.indexOf(order.status), 0);
  if (order.status === "CANCELLED") return <div className="order-status"><strong><X size={14} /> Order {order.id} was cancelled.</strong></div>;
  return <div className="order-status"><strong><Check size={14} /> Order {order.id} · ₹{order.total}</strong><div className="status-line">{stages.map((stage, index) => <div className={`status-step ${index <= current ? "complete" : ""}`} key={stage}><i />{stage.replaceAll("_", " ")}</div>)}</div></div>;
}
