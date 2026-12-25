"use client";

import dynamic from "next/dynamic";

/** El simulador escribe la hora local: pintarlo también en el servidor daría una hora distinta. */
const PatientChat = dynamic(() => import("./ChatbotSimulator"), {
    ssr: false,
    loading: () => <div className="h-[660px]" aria-hidden />,
});

export default PatientChat;
