package com.cobalt.freight;

import java.util.concurrent.atomic.AtomicBoolean;

public final class OracleState {
    private static final AtomicBoolean SOLVED = new AtomicBoolean(false);

    private OracleState() {
    }

    public static void markSolved() {
        SOLVED.set(true);
    }

    public static boolean isSolved() {
        return SOLVED.get();
    }
}
