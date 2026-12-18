import { Devs } from "../../data/devs";
import { definePlugin } from "../../interface";

const notifBannerRemover = definePlugin({
  name: "NotificationBannerRemover",
  description: "Simply removes that annoying notification banner.",
  author: Devs.LeonimusT,
  patches: [
    {
      find: 'enableVisualRefreshBackground","enableCoreVisualRefresh","',
      replacement: {
        match: /(onAreaMeasurementsAvailable:\w+,slotName:(\w+)}\)=>{)/,
        replace: '$1if($2 === "notifications") return null;',
      },
    },
  ],
});

export default notifBannerRemover;
