import React from "react";
import testingUrl from "../../svgs/testing.svg";
import { notify } from "../../utils/notifications";
import createIcon from "../../utils/icon";

export default function Testing({ ReactLib }: { ReactLib: typeof React }) {
  void ReactLib;
  // One notification of each type, to preview them
  const handleTestNotification = () => {
    notify.info("Info notification", "This one lasts 4 seconds.");
    notify.success("Success notification", "Something went well.");
    notify.warning("Warning notification", "Something may not work.", {
      actions: [{ label: "Action", onClick: () => {} }],
    });
    notify.error("Error notification", "Something failed.", {
      actions: [{ label: "Primary action", primary: true, onClick: () => {} }],
    });
  };

  /** @jsx ReactLib.createElement */
  return (
    <div className="tbg-container">
      <div className="tbg-default-display-flex">
        {createIcon(testingUrl, ReactLib.createElement)}
        <span>Testing</span>
      </div>
      <div className="tbg-plugin-container">
        <div className="tbg-plugin-header">
          <span className="tbg-plugin-name">Demo Notification</span>
          <div className="tbg-plugin-controls">
            <button
              className="tbg-button-secondary"
              onClick={handleTestNotification}
            >
              Test
            </button>
          </div>
        </div>
      </div>
      <div className="tbg-plugin-container">
        <div className="tbg-plugin-header">
          <span className="tbg-plugin-name">
            Reload Teams (useful for the Tauri app)
          </span>
          <div className="tbg-plugin-controls">
            <button
              className="tbg-button-secondary"
              onClick={() => {
                window.location.reload();
              }}
            >
              Reload
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
