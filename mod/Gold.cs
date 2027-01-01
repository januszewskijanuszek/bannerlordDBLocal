// Writes down where the player's gold comes from and goes to, one line per payment, in
// Documents\Mount and Blade II Bannerlord\CalradiaCompanion\gold\<campaign>.jsonl.
// It only listens to what the game announces; nothing is added to the campaign or the save file.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text;
using TaleWorlds.CampaignSystem;
using TaleWorlds.CampaignSystem.ComponentInterfaces;
using TaleWorlds.CampaignSystem.Party;
using TaleWorlds.CampaignSystem.Party.PartyComponents;
using TaleWorlds.CampaignSystem.Roster;
using TaleWorlds.CampaignSystem.Settlements;
using TaleWorlds.CampaignSystem.Settlements.Workshops;
using TaleWorlds.Core;
using TaleWorlds.Localization;

namespace CalradiaLive
{
    internal static class Gold
    {
        private static readonly object Me = new object();
        private static readonly List<string> Waiting = new List<string>();
        private static Campaign _campaign;
        private static string _path, _day;
        private static int _gold;

        /// Called often while the campaign map exists.
        public static void Tick()
        {
            if (_campaign != Campaign.Current) Begin(); else Settle(0);
            Flush();
        }

        private static void Begin()
        {
            _campaign = Campaign.Current;
            _day = null;
            string name = "";
            foreach (char c in _campaign.UniqueGameId ?? "") if (char.IsLetterOrDigit(c)) name += c;
            _path = Path.Combine(SubModule.Folder, "gold", name + ".jsonl");
            _gold = Hero.MainHero.Gold;
            Add("start", "");
            CampaignEvents.HeroOrPartyTradedGold.AddNonSerializedListener(Me, Paid);
            CampaignEvents.PlayerInventoryExchangeEvent.AddNonSerializedListener(Me, Traded);
            CampaignEvents.DailyTickClanEvent.AddNonSerializedListener(Me, NewDay);   // the newest listener is called first, so before the day's money is booked
        }

        private static void Flush()
        {
            if (Waiting.Count == 0) return;
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(_path));
                File.AppendAllText(_path, string.Concat(Waiting), new UTF8Encoding(false));
                Waiting.Clear();
            }
            catch (IOException) { if (Waiting.Count > 5000) Waiting.Clear(); }   // kept, and written with the next ones
            catch (UnauthorizedAccessException) { if (Waiting.Count > 5000) Waiting.Clear(); }
        }

        private static void Add(string kind, string more)
        {
            Settlement at = Settlement.CurrentSettlement;
            Waiting.Add("{\"k\":\"" + kind + "\",\"t\":" + Math.Round(CampaignTime.Now.ToDays, 4).ToString(CultureInfo.InvariantCulture) + ",\"at\":" +
                SubModule.Q(at == null ? null : at.StringId) + ",\"g\":" + _gold + more + "}\n");
        }

        /// Gold that changed without being announced. expected: what the announcement being handled accounts for.
        private static void Settle(int expected)
        {
            int rest = Hero.MainHero.Gold - _gold - expected;
            if (rest == 0) return;
            _gold += rest;
            Add("?", ",\"d\":" + rest);
        }

        private static void Paid(ValueTuple<Hero, PartyBase> from, ValueTuple<Hero, PartyBase> to, ValueTuple<int, string> amount, bool show)
        {
            try
            {
                bool giving = from.Item1 == Hero.MainHero || from.Item2 == PartyBase.MainParty, getting = to.Item1 == Hero.MainHero || to.Item2 == PartyBase.MainParty;
                if (giving == getting || _campaign != Campaign.Current) return;
                string[] by = Callers();
                bool daily = _day != null && Array.Exists(by, c => c.EndsWith(".DailyTickClan"));
                int d = giving ? -amount.Item1 : amount.Item1, real = Hero.MainHero.Gold - _gold;
                if (Math.Sign(d) != Math.Sign(real) || Math.Abs(d) > Math.Abs(real)) d = real;   // it was cut short, for example by an empty purse
                if (d == 0 && !daily) return;
                Settle(d);
                _gold += d;
                ValueTuple<Hero, PartyBase> other = giving ? to : from;
                string who = other.Item1 != null ? other.Item1.Name.ToString() : other.Item2 != null && other.Item2.Name != null ? other.Item2.Name.ToString() : null;
                StringBuilder b = new StringBuilder(",\"d\":").Append(d).Append(",\"who\":").Append(SubModule.Q(who)).Append(",\"by\":[");
                for (int i = 0; i < by.Length; i++) b.Append(i == 0 ? "" : ",").Append(SubModule.Q(by[i]));
                b.Append(']');
                if (daily) { b.Append(_day); _day = null; }
                Add("pay", b.ToString());
            }
            catch (Exception) { }   // never disturb the game; what is missed shows up as unannounced
        }

        /// Who asked for the payment: the names of the game's own functions, which are the same in every language.
        private static string[] Callers()
        {
            List<string> names = new List<string>();
            foreach (StackFrame f in new StackTrace(2, false).GetFrames() ?? new StackFrame[0])
            {
                MethodBase m = f.GetMethod();
                Type t = m == null ? null : m.DeclaringType;
                if (t == null) continue;
                string n = t.FullName ?? t.Name;
                if (names.Count == 0 && (n.Contains("MbEvent") || n.Contains("CampaignEvent") || n.Contains("GiveGoldAction") || n.StartsWith("CalradiaLive") || n.StartsWith("System."))) continue;
                names.Add(n.Substring(n.LastIndexOf('.') + 1) + "." + m.Name);
                if (names.Count == 4) break;
            }
            return names.ToArray();
        }

        private static void Traded(List<ValueTuple<ItemRosterElement, int>> bought, List<ValueTuple<ItemRosterElement, int>> sold, bool trading)
        {
            try
            {
                if (!trading || _campaign != Campaign.Current || bought.Count + sold.Count == 0) return;
                Add("trade", ",\"buy\":" + Goods(bought) + ",\"sell\":" + Goods(sold));
            }
            catch (Exception) { }
        }

        private static string Goods(List<ValueTuple<ItemRosterElement, int>> rows)
        {
            StringBuilder b = new StringBuilder("[");
            foreach (ValueTuple<ItemRosterElement, int> r in rows)
            {
                ItemObject i = r.Item1.EquipmentElement.Item;
                if (i == null) continue;
                int have = 0;
                foreach (ItemRosterElement e in MobileParty.MainParty.ItemRoster) if (e.EquipmentElement.Item == i) have += e.Amount;
                string type = i.IsCraftedByPlayer ? "forged" : i.IsFood ? "food" : i.HasHorseComponent || i.IsAnimal ? "horse" : i.IsTradeGood ? "good" : "gear";
                b.Append(b.Length == 1 ? "[" : ",[").Append(SubModule.Q(i.StringId)).Append(',').Append(SubModule.Q(i.Name.ToString())).Append(",\"").Append(type).Append("\",");
                b.Append(r.Item1.Amount).Append(',').Append(r.Item2).Append(',').Append(have).Append(']');
            }
            return b.Append(']').ToString();
        }

        /// The game's own list of the day's income and expenses, taken just before it is paid.
        private static void NewDay(Clan clan)
        {
            try
            {
                if (clan != Clan.PlayerClan || _campaign != Campaign.Current) return;
                ClanFinanceModel model = Campaign.Current.Models.ClanFinanceModel;
                Dictionary<string, string> keys = new Dictionary<string, string>();
                for (Type t = model.GetType(); t != null; t = t.BaseType)
                    foreach (FieldInfo f in t.GetFields(BindingFlags.Static | BindingFlags.NonPublic | BindingFlags.Public | BindingFlags.DeclaredOnly))
                    {
                        TextObject text = f.FieldType == typeof(TextObject) ? f.GetValue(null) as TextObject : null;
                        if (text != null) keys[text.ToString()] = f.Name.TrimStart('_');
                    }
                StringBuilder b = new StringBuilder(",\"sum\":[");
                bool first = true;
                foreach (ValueTuple<string, float> l in model.CalculateClanGoldChange(clan, true, false, false).GetLines())
                {
                    string key;
                    b.Append(first ? "[" : ",[").Append(SubModule.Q(keys.TryGetValue(l.Item1, out key) ? key : l.Item1)).Append(',').Append(SubModule.N(l.Item2)).Append(']');
                    first = false;
                }
                b.Append("],\"parts\":[");
                first = true;
                List<string[]> names = Names(clan);
                foreach (ValueTuple<string, float> l in model.CalculateClanGoldChange(clan, true, false, true).GetLines())
                {
                    if (keys.ContainsKey(l.Item1)) continue;
                    string[] best = null;
                    foreach (string[] n in names)
                        if (n[2].Length > 0 && (n[0] == "fief") == (l.Item2 > 0 && n[0] != "caravan") && l.Item1.Contains(n[2]) && (best == null || n[2].Length > best[2].Length)) best = n;
                    b.Append(first ? "[" : ",[").Append(SubModule.Q(best == null ? l.Item1 : best[2])).Append(',').Append(SubModule.N(l.Item2)).Append(',');
                    b.Append(SubModule.Q(best == null ? null : best[0])).Append(',').Append(SubModule.Q(best == null ? null : best[1])).Append(']');
                    first = false;
                }
                b.Append("],\"shops\":[");
                first = true;
                foreach (Workshop w in Hero.MainHero.OwnedWorkshops)
                {
                    b.Append(first ? "[" : ",[").Append(SubModule.Q(w.Settlement.StringId)).Append(',').Append(SubModule.Q(w.WorkshopType.StringId)).Append(',').Append(model.CalculateOwnerIncomeFromWorkshop(w)).Append(']');
                    first = false;
                }
                _day = b.Append(']').ToString();
            }
            catch (Exception) { _day = null; }
        }

        /// What the lines of that list can be about: {kind, id, name}.
        private static List<string[]> Names(Clan clan)
        {
            List<string[]> names = new List<string[]>();
            foreach (Town f in clan.Fiefs)
            {
                names.Add(new[] { "fief", f.Settlement.StringId, f.Name.ToString() });
                foreach (Village v in f.Villages) names.Add(new[] { "fief", v.Settlement.StringId, v.Name.ToString() });
                if (f.GarrisonParty != null) names.Add(new[] { "garrison", f.Settlement.StringId, f.GarrisonParty.Name.ToString() });
            }
            foreach (WarPartyComponent p in clan.WarPartyComponents) names.Add(new[] { "party", p.MobileParty.StringId, p.Name.ToString() });
            List<Hero> people = new List<Hero>(clan.AliveLords);
            people.AddRange(clan.Companions);
            foreach (Hero h in people)
                foreach (CaravanPartyComponent c in h.OwnedCaravans)
                {
                    names.Add(new[] { "caravan", c.MobileParty.StringId, c.Name.ToString() });
                    if (c.Leader != null) names.Add(new[] { "caravan", c.MobileParty.StringId, c.Leader.Name.ToString() });
                }
            return names;
        }
    }
}
