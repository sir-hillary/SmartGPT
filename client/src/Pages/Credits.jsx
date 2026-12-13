import React, { useCallback, useEffect, useState } from "react";
import { useAppContext } from "../Context/AppContext";
import { authConfig, getErrorMessage } from "../utils/api";

const Credits = () => {
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [purchasingPlanId, setPurchasingPlanId] = useState(null);
  const { token, axios } = useAppContext();

  const fetchPlans = useCallback(async () => {
    setLoading(true);
    setErrorMessage("");

    try {
      const { data } = await axios.get("/api/credits/plan");
      if (data.success) {
        setPlans(Array.isArray(data.plans) ? data.plans : []);
      } else {
        setErrorMessage(data.message || "Failed to fetch credit plans.");
      }
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "Failed to fetch credit plans."));
    } finally {
      setLoading(false);
    }
  }, [axios]);

  const purchasePlan = async (planId) => {
    if (purchasingPlanId) return;

    setPurchasingPlanId(planId);
    setErrorMessage("");
    let redirecting = false;

    try {
      const { data } = await axios.post(
        "/api/credits/purchase",
        { planId },
        authConfig(token)
      );

      if (!data.success) {
        setErrorMessage(data.message || "Unable to start checkout.");
        return;
      }

      if (typeof data.url !== "string" || !data.url) {
        setErrorMessage("Checkout URL was not returned.");
        return;
      }

      redirecting = true;
      window.location.assign(data.url);
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "Unable to start checkout."));
    } finally {
      if (!redirecting) {
        setPurchasingPlanId(null);
      }
    }
  };

  useEffect(() => {
    fetchPlans();
  }, [fetchPlans]);

  return (
    <main className="h-full w-full overflow-y-auto px-4 py-10 sm:px-6 lg:px-10">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 text-center">
          <p className="text-sm font-semibold uppercase tracking-[0.18em] text-[#0077FF] dark:text-[#38BDF8]">
            SmartGPT credits
          </p>
          <h1 className="mt-2 text-3xl font-semibold text-slate-900 dark:text-white">
            Choose a plan
          </h1>
          <p className="mt-2 text-sm text-slate-500 dark:text-sky-200">
            Secure checkout through Stripe. Credits are added after payment confirmation.
          </p>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mx-auto mb-6 flex max-w-2xl items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            <span>{errorMessage}</span>
            {!plans.length && (
              <button
                type="button"
                onClick={fetchPlans}
                className="shrink-0 font-semibold underline"
              >
                Retry
              </button>
            )}
          </div>
        )}

        {loading ? (
          <div className="flex min-h-64 items-center justify-center" aria-label="Loading credit plans">
            <div className="h-10 w-10 animate-spin rounded-full border-4 border-sky-200 border-t-[#0077FF]" />
          </div>
        ) : plans.length === 0 ? (
          <div className="mx-auto max-w-xl rounded-2xl border border-dashed border-sky-300 px-6 py-12 text-center dark:border-sky-900">
            <h2 className="text-lg font-semibold text-slate-800 dark:text-white">
              No plans are available
            </h2>
            <p className="mt-2 text-sm text-slate-500 dark:text-sky-200">
              Please try again shortly.
            </p>
            <button
              type="button"
              onClick={fetchPlans}
              className="mt-5 rounded-xl bg-[#0077FF] px-4 py-2 text-sm font-medium text-white hover:bg-[#005fcc]"
            >
              Reload plans
            </button>
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-3">
            {plans.map((plan) => {
              const isPurchasing = purchasingPlanId === plan._id;
              return (
                <article
                  key={plan._id}
                  className={`flex flex-col rounded-2xl border p-6 shadow-sm transition hover:-translate-y-1 hover:shadow-lg ${
                    plan._id === "pro"
                      ? "border-[#38BDF8] bg-sky-50 dark:bg-sky-950/60"
                      : "border-slate-200 bg-white dark:border-sky-900 dark:bg-transparent"
                  }`}
                >
                  <div className="flex-1">
                    <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
                      {plan.name}
                    </h2>
                    <p className="mt-4 text-3xl font-bold text-[#0077FF] dark:text-[#38BDF8]">
                      ${plan.price}
                      <span className="ml-1 text-sm font-normal text-slate-500 dark:text-sky-200">
                        / {plan.credits} credits
                      </span>
                    </p>
                    <ul className="mt-5 space-y-2 text-sm text-slate-600 dark:text-sky-100">
                      {plan.features?.map((feature) => (
                        <li key={feature} className="flex gap-2">
                          <span className="text-[#0D9488]" aria-hidden="true">✓</span>
                          <span>{feature}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <button
                    type="button"
                    onClick={() => purchasePlan(plan._id)}
                    disabled={Boolean(purchasingPlanId)}
                    aria-busy={isPurchasing}
                    className="mt-7 rounded-xl bg-[#0077FF] py-3 font-medium text-white transition hover:bg-[#005fcc] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isPurchasing ? "Opening checkout..." : "Buy now"}
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
};

export default Credits;
