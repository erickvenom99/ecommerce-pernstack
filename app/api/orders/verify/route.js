import { prisma } from "@/lib/prisma";
import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import axios from "axios";

export async function POST(request) {
    try {
        const { userId } = await auth();
        if (!userId) {
            return NextResponse.json({ error: "Unauthorized user" }, { status: 401 });
        }

        const { reference } = await request.json();
        if (!reference) {
            return NextResponse.json({ error: "Payment reference is required" }, { status: 400 });
        }

        // 1. Find the pending/existing orders tied to this reference and user
        const matchingOrders = await prisma.order.findMany({
            where: {
                paymentReference: reference,
                userId,
            },
        });

        if (matchingOrders.length === 0) {
            return NextResponse.json({ error: "No matching orders found for reference" }, { status: 404 });
        }

        // Idempotency check: if webhook already marked all orders as paid, return early
        const allAlreadyPaid = matchingOrders.every((order) => order.isPaid);
        if (allAlreadyPaid) {
            return NextResponse.json({
                message: "Order already verified",
                verified: true,
            }, { status: 200 });
        }

        // 2. Verify directly with Paystack's Transaction Verify API
        const verifyRes = await axios.get(
            `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
            {
                headers: {
                    Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
                },
            }
        );

        const txData = verifyRes.data?.data;

        if (!txData || txData.status !== "success") {
            return NextResponse.json(
                { error: `Payment not completed (status: ${txData?.status || "unknown"})` },
                { status: 400 }
            );
        }

        // 3. Verify paid amount matches total of sub-orders (in kobo/pesewas)
        const expectedTotal = matchingOrders.reduce((sum, order) => sum + Number(order.total), 0);
        const expectedAmountInKobo = Math.round(expectedTotal * 100);

        if (Number(txData.amount) < expectedAmountInKobo) {
            return NextResponse.json(
                { error: "Paid amount does not match order total" },
                { status: 400 }
            );
        }

        // 4. Atomically mark orders paid and clear DB cart
        await prisma.$transaction([
            prisma.order.updateMany({
                where: {
                    paymentReference: reference,
                    userId,
                },
                data: {
                    isPaid: true,
                    status: "ORDER_PLACED",
                },
            }),
            prisma.user.update({
                where: { id: userId },
                data: { cart: {} },
            }),
        ]);

        return NextResponse.json({
            message: "Payment verified and order confirmed",
            verified: true,
        }, { status: 200 });

    } catch (error) {
        console.error("Order verification failed:", error?.response?.data || error);
        return NextResponse.json(
            { error: error?.response?.data?.message || error.message || "Verification failed" },
            { status: 500 }
        );
    }
}