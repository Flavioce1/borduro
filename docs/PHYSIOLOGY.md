# The physiology models and what the studies say

Every watt and every second Borduro gives comes from a few published models. This page says which formula the code
uses, how it compares with studies whose full text was read, and where it should not be trusted. The code and this
page were compared in December 2026; the sources are [at the end](#sources).

| Model | In the code | Against the studies |
| --- | --- | --- |
| Critical power | `P = CP + W′ / t`, from the best 5 and 20 minutes | Right form, valid for about 2 to 20 minutes |
| W′ recovery | Exponential, `τ = W′ / (CP − P)` (Skiba 2015) | Close in repeated efforts; too fast after a full emptying |
| Training load | `hours × (NP / CP)² × 100`, averages over 42 and 7 days | Usual formulas; a convention, little tested |
| Heart-rate drift | Heart rate now against minutes 5 to 10, at the same power | Same comparison as the studies; no agreed limit |
| Long efforts | Power law past an hour | Right form; extrapolated from 5 and 20-minute efforts |
| Speed on the road | Weight, rolling and air resistance (Martin 1998) | Right form; bike and position are assumed |

## Critical power and W′

CP is the border between a steady effort and one that drains the reserve W′. It is not a power held for ever: most
studies measure 20 to 40 minutes, sometimes over an hour [1, 2]. At the low end of the uncertainty on their own CP, 11
riders lasted 43.5 minutes on average, from 20 to 67 [3].

- **Two efforts are the minimum.** Reviews ask for at least three, from 2 to 15 minutes, because two points always fit
  and leave no sign of an error [2]. Borduro only sees the best 5 and 20 minutes of past rides, or the two powers a rider
  without rides types, and nothing says they were ridden all-out: a best effort below the real one gives a wrong CP or
  W′. `profileDoubt` flags the impossible cases only.
- **The safety margin** (5 % by default) lowers CP and W′ together, everywhere they are used.
- **Under 2 minutes** the formula promises powers nobody has: the rider's best 5 seconds and best minute limit it
  ([`shortEfforts.ts`](../src/engine/shortEfforts.ts)). When no ride gives them, no maximum is announced above the
  2-minute power.

## Recovery of the reserve

This is the least certain number on the screen. What was spent comes back exponentially, faster the easier the rider
goes: `τ = W′ / (CP − P)`, Skiba's differential model. At CP nothing comes back; 10 % under it, about a third in 5
minutes; at half of CP, most of it.

A 2025 study compared five formulas on 13 competitive cyclists riding intervals to exhaustion [4]. When they gave up,
the reserve should read 0 %. Replaying their 20 s / 10 s intervals:

| Formula | Reserve at exhaustion, average | Typical error for one rider |
| --- | --- | --- |
| `τ = W′ / (CP − P)`, used now | −13 % of W′ | 25 points |
| `τ = 546 e^(−0.01 (CP − P)) + 316` s, used before December 2026 | −95 % | 95 points |

The former formula belongs to another form of the model (Skiba 2012, an average over a whole session) and was used
second by second by mistake. It also gave back half of the reserve in 10 minutes at CP itself.

No formula is right for everybody. Measured recovery is fast in the first half minute, then slow [5]; it differs from
one rider to the next, and slows down after each effort. A single time constant cannot follow that. In particular,
after a reserve emptied to the bottom and more than 4 minutes easy, the reserve reads about 25 points too high.

## Training load and freshness

The load uses CP where the usual formula (TSS) uses FTP. In 17 cyclists the two were 7 W apart on average, but from
−19 to +33 W for one rider [6]. Because the CP used here carries the safety margin, the load reads about 12 % **higher**
than a TSS built on 95 % of the 20-minute power. It is close to one built on a power really held for an hour (8 riders
in a study reported in [1]).

Fitness (42 days) and fatigue (7 days) are the averages of the Performance Manager Chart, a simplification of Banister's
fitness-fatigue model. The constants are the same for everybody. In elite skaters, the fatigue part did not improve the
prediction of performance [7]. The bands (+10, −10, −25) are a coaching convention: no measurement was found
behind them. Read freshness as "more or less training than usual", not as a prediction.

## Heart-rate drift

The drift compares the heart rate of the last 5 minutes with minutes 5 to 10 of the ride. Heart rate follows power
along a line that does not start at zero, about `80 + 0.37 × watts` in 14 track cyclists [8]. Dividing one by the other
would therefore read a drop in power as a drift: riding 17 % easier would show +10 % with no drift at all. The code
compares with the heart rate expected at the current power, taken as following its square root. For power within 20 %,
this stays within 2 points of that line. A sensor may miss up to one minute of minutes 5 to 10: on made-up rides, this
moves the drift by about 3 points at worst.

The alert at 10 % is a choice. In 82,303 marathon runners, 10 % is where the drift stopped being called low [9]. The
drift says that something costs more than at the start; it does not say what (heat, thirst, fatigue).

## Long efforts

Fitted on short efforts, the critical power model is unrealistic past 15 to 25 minutes, and a power law describes long
efforts better [10]. The pace plan and the coach's answers ([`longEfforts.ts`](../src/engine/longEfforts.ts)) keep CP and
W′ up to an hour, then lower the power along the power law through the rider's 5 and 20-minute powers.

Nothing here accounts for heat, sleep, food or the hours already ridden: two hours from the finish, the answer is the
same after ten minutes or after three hours of riding.

## Sources

Read in full text or in the sections that matter here (open-access copies):

1. Chorley A., Lamb K. L. (2020), review of critical power and W′ in cycling. *Sports* 8:123.
   [doi:10.3390/sports8090123](https://doi.org/10.3390/sports8090123)
2. Leo P. et al. (2022), review of power profiling in cycling. *Eur J Appl Physiol* 122:301.
   [doi:10.1007/s00421-021-04833-y](https://doi.org/10.1007/s00421-021-04833-y)
3. Black M. I. et al. (2017), fatigue in the different intensity domains. *J Appl Physiol* 122:446.
   [doi:10.1152/japplphysiol.00942.2016](https://doi.org/10.1152/japplphysiol.00942.2016)
4. Welburn A. J. et al. (2025), W′ reconstitution modelling during intermittent exercise performed to task failure.
   *Eur J Appl Physiol*. [doi:10.1007/s00421-025-05912-0](https://doi.org/10.1007/s00421-025-05912-0)
5. Chorley A. et al. (2022), bi-exponential modelling of W′ reconstitution. *Eur J Appl Physiol* 122.
   [doi:10.1007/s00421-021-04874-3](https://doi.org/10.1007/s00421-021-04874-3)
6. Karsten B. et al. (2021), critical power against a 20-minute FTP test. *Front Physiol* 11:613151.
   [doi:10.3389/fphys.2020.613151](https://doi.org/10.3389/fphys.2020.613151)
7. Marchal A. et al. (2025), statistical flaws of the fitness-fatigue model. *Sci Rep* 15:3706.
   [doi:10.1038/s41598-025-88153-7](https://doi.org/10.1038/s41598-025-88153-7)
8. Dunst A. K. et al. (2024), cadence and power in track cyclists. *Front Physiol* 15:1343601.
   [doi:10.3389/fphys.2024.1343601](https://doi.org/10.3389/fphys.2024.1343601)
9. Smyth B. et al. (2022), decoupling of internal and external workload during a marathon. *Sports Med* 52:2283.
   [doi:10.1007/s40279-022-01680-5](https://doi.org/10.1007/s40279-022-01680-5)
10. Drake J. P. et al. (2024), power laws vs critical power. *Eur J Appl Physiol* 124:507.
    [doi:10.1007/s00421-023-05274-5](https://doi.org/10.1007/s00421-023-05274-5)

Known only through the papers above, not opened: Skiba 2012 and 2015 (the W′ balance formulas), Banister 1975 (the
fitness-fatigue model). Not opened either: Martin 1998 (the road model), and the articles by Coggan and Friel behind
normalized power, TSS, the zones and the freshness bands. Normalized power, TSS and the zones were checked against the
open-source code of [GoldenCheetah](https://github.com/GoldenCheetah/GoldenCheetah) instead.
