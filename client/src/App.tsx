import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch, useLocation } from "wouter";
import ExitIntentModal from "@/components/ExitIntentModal";
import { useLayoutEffect } from "react";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";
import GetStarted from "./pages/GetStarted";
import Search, { Portfolio } from "./pages/Search";
import SearchComingSoon from "./pages/SearchComingSoon";
import ListingDetail from "./pages/ListingDetail";
import Neighborhoods from "./pages/Neighborhoods";
import NeighborhoodDetail from "./pages/NeighborhoodDetail";
import CityFinder from "./pages/CityFinder";
import Team from "./pages/Team";
import Testimonials from "./pages/Testimonials";
import Valuation from "./pages/Valuation";
import Contact from "./pages/Contact";
import Sell from "./pages/Sell";
import Lease from "./pages/Lease";
import Join from "./pages/Join";
import Links from "./pages/Links";
import Convince, { ConvinceShared } from "./pages/Convince";
import Privacy from "./pages/Privacy";
import Terms from "./pages/Terms";
import Deals from "./pages/Deals";
import Apartments from "./pages/Apartments";
import ApartmentsTeam from "./pages/ApartmentsTeam";
import ApartmentsForm from "./pages/ApartmentsForm";
import ApartmentsAgents from "./pages/ApartmentsAgents";
import ApartmentsUnsubscribe from "./pages/ApartmentsUnsubscribe";
import ApartmentsOffice from "./pages/ApartmentsOffice";
import ApartmentsAdmin from "./pages/ApartmentsAdmin";
import Admin from "./pages/Admin";
import { usePageTracking } from "./hooks/usePageTracking";
import { FEATURES } from "@shared/site";

/**
 * GLOBAL RULE: every internal navigation resets scroll to the top of the new
 * page. Keyed off the wouter location, so it covers all current and future
 * routes automatically. If the target URL carries a #hash, scroll to that
 * element instead (used by in-page anchors like /#get-started).
 */
function ScrollToTop() {
  const [location] = useLocation();
  useLayoutEffect(() => {
    const hash = window.location.hash;
    if (hash) {
      const el = document.querySelector(hash);
      if (el) {
        el.scrollIntoView({ behavior: "auto", block: "start" });
        return;
      }
    }
    window.scrollTo(0, 0);
  }, [location]);
  return null;
}

function Router() {
  usePageTracking(); // first-party page-view analytics (anonymous; admin paths excluded)
  return (
    <>
      <ScrollToTop />
      <Switch>
      <Route path={"/"} component={Home} />
      <Route path={"/get-started"} component={GetStarted} />
      <Route path={"/search"} component={Search} />
      <Route path={"/portfolio"} component={Portfolio} />
      {/* Pre-IDX: direct listing/neighborhoods URLs show the coming-soon
          treatment instead of placeholder homes (code kept intact). */}
      <Route
        path={"/listing/:slug"}
        component={FEATURES.SHOW_PROPERTY_SEARCH ? ListingDetail : SearchComingSoon}
      />
      <Route
        path={"/neighborhoods"}
        component={FEATURES.SHOW_PROPERTY_SEARCH ? Neighborhoods : SearchComingSoon}
      />
      <Route path={"/city-finder"} component={CityFinder} />
      <Route path={"/city-finder/:slug"} component={CityFinderShared} />
      <Route path={"/team"} component={Team} />
      <Route path={"/testimonials"} component={Testimonials} />
      <Route path={"/valuation"} component={Valuation} />
      <Route path={"/contact"} component={Contact} />
      <Route path={"/sell"} component={Sell} />
      <Route path={"/lease"} component={Lease} />
      <Route path={"/join"} component={Join} />
      <Route path={"/links"} component={Links} />
      <Route path={"/convince"} component={Convince} />
      <Route path={"/convince/:slug"} component={ConvinceShared} />
      <Route path={"/privacy"} component={Privacy} />
      <Route path={"/terms"} component={Terms} />
      {/* Builder Deals owns its own logo-only shell and suppresses global promos. */}
      <Route path={"/deals"} component={Deals} />
      <Route path={"/deals/mine"} component={Deals} />
      <Route path={"/deals/team"} component={Deals} />
      {/* Apartments (Dec 21, 2026): same light shell as Builder Deals. */}
      <Route path={"/apartments"} component={Apartments} />
      <Route path={"/apartments/team"} component={ApartmentsTeam} />
      {/* Outside agents on the subscription: sign up, sign in, their account. Not linked from anywhere yet. */}
      <Route path={"/apartments/agents"} component={ApartmentsAgents} />
      <Route path={"/apartments/unsubscribe"} component={ApartmentsUnsubscribe} />
      <Route path={"/apartments/office"} component={ApartmentsOffice} />
      <Route path={"/apartments/admin"} component={ApartmentsAdmin} />
      <Route path={"/apartments/f/:token"} component={ApartmentsForm} />
      <Route path={"/admin"} component={Admin} />
      <Route path={"/admin/:tab"} component={Admin} />
      <Route path={"/404"} component={NotFound} />
      {/* City & neighborhood landing pages resolved by slug (must be last before fallback) */}
      <Route path={"/:slug"} component={NeighborhoodDetail} />
      {/* Final fallback route */}
      <Route component={NotFound} />
      </Switch>
    </>
  );
}

// NOTE: About Theme
// - First choose a default theme according to your design style (dark or light bg), than change color palette in index.css
//   to keep consistent foreground/background color across components
// - If you want to make theme switchable, pass `switchable` ThemeProvider and use `useTheme` hook

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider
        defaultTheme="light"
        // switchable
      >
        <TooltipProvider>
          <Toaster />
          <Router />
          {/* Desktop-only, once per session, single CTA. */}
          <ExitIntentModal />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
import { CityFinderShared } from "./pages/CityFinder";
