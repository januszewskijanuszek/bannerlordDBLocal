// Read-only companion module: every few seconds it writes a snapshot of the
// running campaign to Documents\Mount and Blade II Bannerlord\CalradiaCompanion\live.json.
// It adds nothing to the campaign or the save file, so it can be removed at any time.
using System;
using System.Globalization;
using System.IO;
using System.Text;
using TaleWorlds.CampaignSystem;
using TaleWorlds.CampaignSystem.GameState;
using TaleWorlds.CampaignSystem.Party;
using TaleWorlds.CampaignSystem.Settlements;
using TaleWorlds.CampaignSystem.Settlements.Workshops;
using TaleWorlds.Core;
using TaleWorlds.ObjectSystem;
using TaleWorlds.MountAndBlade;

namespace CalradiaLive
{
    public class SubModule : MBSubModuleBase
    {
        private const float Interval = 3f;
        private float _wait, _look;
        private int _fails;
        private static int _count;

        internal static string Folder
        {
            get
            {
                return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
                    "Mount and Blade II Bannerlord", "CalradiaCompanion");
            }
        }

        protected override void OnApplicationTick(float dt)
        {
            base.OnApplicationTick(dt);
            _wait += dt;
            _look += dt;
            if (_look > 0.5f)
            {
                _look = 0f;
                try { if (Ready()) Gold.Tick(); } catch (Exception) { }
            }
            if (_wait < Interval) return;
            _wait = 0f;
            try
            {
                if (!Ready()) return;
                Write(Snapshot());
                _fails = 0;
            }
            catch (IOException) { }      // the app was reading the file; try again next time
            catch (UnauthorizedAccessException) { }
            catch (Exception e)          // never disturb the game: report it, then try again after a growing pause (a minute at most)
            {
                _wait = -Math.Min(57f, 3f * _fails++);
                if (_fails > 1) return;
                try { File.WriteAllText(Path.Combine(Folder, "error.txt"), e.ToString()); } catch (Exception) { }
            }
        }

        /// While a save loads, the campaign exists but is only half built. It is whole once the map has opened.
        private static bool Ready()
        {
            if (Campaign.Current == null || Game.Current == null || Game.Current.GameStateManager == null) return false;
            bool map = false;
            foreach (GameState s in Game.Current.GameStateManager.GameStates) if (s is MapState) map = true;
            return map && Hero.MainHero != null && MobileParty.MainParty != null;
        }

        private static void Write(string json)
        {
            Directory.CreateDirectory(Folder);
            string path = Path.Combine(Folder, "live.json"), tmp = path + ".tmp";
            File.WriteAllText(tmp, json, new UTF8Encoding(false));
            if (File.Exists(path)) File.Replace(tmp, path, null); else File.Move(tmp, path);
        }

        internal static string N(double v)
        {
            return double.IsNaN(v) || double.IsInfinity(v) ? "0" : Math.Round(v, 2).ToString(CultureInfo.InvariantCulture);
        }

        internal static string Q(string s)
        {
            if (s == null) return "null";
            StringBuilder b = new StringBuilder("\"");
            foreach (char c in s)
            {
                if (c == '"' || c == '\\') b.Append('\\').Append(c);
                else if (c < ' ') b.Append(' ');
                else b.Append(c);
            }
            return b.Append('"').ToString();
        }

        private static string Snapshot()
        {
            Hero me = Hero.MainHero;
            MobileParty party = MobileParty.MainParty;
            StringBuilder b = new StringBuilder(200000);
            b.Append("{\"game\":").Append(Q(Campaign.Current.UniqueGameId));
            b.Append(",\"days\":").Append(N(CampaignTime.Now.ToDays));
            b.Append(",\"player\":{\"gold\":").Append(me.Gold).Append(",\"health\":").Append(me.HitPoints);
            b.Append(",\"influence\":").Append(N(Clan.PlayerClan.Influence)).Append(",\"renown\":").Append(N(Clan.PlayerClan.Renown));
            b.Append(",\"troops\":").Append(party.MemberRoster.TotalManCount).Append(",\"wounded\":").Append(party.MemberRoster.TotalWounded);
            b.Append(",\"prisoners\":").Append(party.PrisonRoster.TotalManCount).Append(",\"morale\":").Append(N(party.Morale));
            b.Append(",\"food\":").Append(N(party.Food)).Append(",\"speed\":").Append(N(party.Speed));
            b.Append("},\"heroes\":[");
            bool first = true;
            foreach (Hero h in Hero.AllAliveHeroes)
            {
                Settlement at = h.CurrentSettlement;
                b.Append(first ? "[" : ",["); first = false;
                b.Append(Q(h.StringId)).Append(',').Append(Q(h.HeroState.ToString())).Append(',');
                b.Append(Q(h.Clan == null ? null : h.Clan.StringId)).Append(',').Append(Q(at == null ? null : at.StringId)).Append(',');
                b.Append(h.Gold).Append(',').Append(h == me ? 0 : (int)h.GetRelation(me)).Append(',');
                b.Append(Q(h.Spouse == null ? null : h.Spouse.StringId)).Append(',').Append(h.IsPregnant ? 1 : 0).Append(',');
                b.Append(h.PartyBelongedTo == null ? 0 : 1).Append(',').Append(Q(h.Name == null ? null : h.Name.ToString())).Append(',');
                PartyBase jail = h.PartyBelongedToAsPrisoner;
                b.Append(Q(h.PartyBelongedTo == null ? null : h.PartyBelongedTo.StringId)).Append(',');
                b.Append(Q(jail == null || jail.Settlement == null ? null : jail.Settlement.StringId)).Append(',');
                b.Append(Q(jail == null || jail.MobileParty == null ? null : jail.MobileParty.StringId)).Append(',');
                b.Append(Q(h.LastKnownClosestSettlement == null ? null : h.LastKnownClosestSettlement.StringId)).Append(']');
            }
            b.Append("],\"parties\":[");
            first = true;
            foreach (MobileParty p in MobileParty.All)
            {
                if (!p.IsActive || p.IsGarrison || p.IsMilitia) continue;
                b.Append(first ? "[" : ",["); first = false;
                b.Append(Q(p.StringId)).Append(',').Append(N(p.GetPosition2D.x)).Append(',').Append(N(p.GetPosition2D.y)).Append(',');
                b.Append(p.MemberRoster.TotalManCount).Append(',').Append(Q(p.LeaderHero == null ? null : p.LeaderHero.StringId)).Append(',');
                b.Append(Q(p.ActualClan == null ? null : p.ActualClan.StringId)).Append(',');
                b.Append(Q(p.IsLordParty ? "Lord" : p.IsCaravan ? "Caravan" : p.IsBandit ? "Bandit" : p.IsVillager ? "Villager" : "Other")).Append(',');
                b.Append(p.IsMainParty ? 1 : 0).Append(',');
                b.Append(Q(p.CurrentSettlement == null ? null : p.CurrentSettlement.StringId)).Append(',');
                b.Append(Q(p.TargetSettlement == null ? null : p.TargetSettlement.StringId)).Append(',');
                b.Append(p.Army == null ? 0 : 1).Append(']');
            }
            b.Append("],\"settlements\":[");
            first = true;
            foreach (Settlement s in Settlement.All)
            {
                if (s.Town == null) continue;
                b.Append(first ? "[" : ",["); first = false;
                b.Append(Q(s.StringId)).Append(',').Append(Q(s.OwnerClan == null ? null : s.OwnerClan.StringId)).Append(',');
                b.Append(N(s.Town.Prosperity)).Append(',').Append(N(s.Town.Loyalty)).Append(',').Append(N(s.Town.Security)).Append(',');
                b.Append(N(s.Town.FoodStocks)).Append(',').Append(s.IsUnderSiege ? 1 : 0).Append(',').Append(Q(s.Name.ToString())).Append(']');
            }
            b.Append("],\"clans\":[");
            first = true;
            foreach (Clan c in Clan.All)
            {
                b.Append(first ? "[" : ",["); first = false;
                b.Append(Q(c.StringId)).Append(',').Append(Q(c.Kingdom == null ? null : c.Kingdom.StringId)).Append(',').Append(N(c.Influence)).Append(']');
            }
            b.Append("],\"wars\":[");
            first = true;
            IFaction side = Clan.PlayerClan.MapFaction;
            foreach (Kingdom k in Kingdom.All)
            {
                if (k.IsEliminated || side == null || k == side || !side.IsAtWarWith(k)) continue;
                b.Append(first ? "" : ","); first = false;
                b.Append(Q(k.StringId));
            }
            b.Append("],\"raids\":[");
            first = true;
            foreach (Settlement s in Settlement.All)
            {
                if (!s.IsVillage || !s.IsUnderRaid || s.OwnerClan != Clan.PlayerClan) continue;
                b.Append(first ? "[" : ",["); first = false;
                b.Append(Q(s.StringId)).Append(',').Append(Q(s.Name.ToString())).Append(']');
            }
            b.Append("],\"workshops\":[");
            first = true;
            foreach (Workshop w in me.OwnedWorkshops)
            {
                if (w.WorkshopType == null || w.Settlement == null) continue;
                b.Append(first ? "[" : ",["); first = false;
                b.Append(Q(w.Settlement.StringId)).Append(',').Append(Q(w.Tag)).Append(',').Append(Q(w.WorkshopType.StringId)).Append(',');
                b.Append(w.Capital).Append(',').Append(N(w.LastRunCampaignTime.ElapsedDaysUntilNow)).Append(']');
            }
            b.Append(']');
            if (_count++ % 10 == 0) Market(b);   // prices move slowly: every 30 seconds is plenty
            return b.Append('}').ToString();
        }

        private static void Market(StringBuilder b)
        {
            b.Append(",\"market\":[");
            bool first = true;
            var kinds = MBObjectManager.Instance.GetObjectTypeList<ItemCategory>();
            foreach (Settlement s in Settlement.All)
            {
                if (!s.IsTown) continue;
                b.Append(first ? "[" : ",["); first = false;
                b.Append(Q(s.StringId)).Append(',').Append(s.Town.Gold).Append(",{");
                bool firstKind = true;
                foreach (ItemCategory c in kinds)
                {
                    b.Append(firstKind ? "" : ","); firstKind = false;
                    b.Append(Q(c.StringId)).Append(":[").Append(Math.Round(s.Town.MarketData.GetPriceFactor(c), 3).ToString(CultureInfo.InvariantCulture));
                    b.Append(',').Append(s.Town.MarketData.GetItemCountOfCategory(c)).Append(']');
                }
                b.Append("}]");
            }
            b.Append(']');
        }
    }
}
