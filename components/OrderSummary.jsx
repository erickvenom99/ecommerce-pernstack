"use client";

import { PlusIcon, SquarePenIcon, XIcon } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import AddressModal from './AddressModal';
import { useDispatch, useSelector } from 'react-redux';
import toast from 'react-hot-toast';
import { useRouter } from 'next/navigation';
import { useAuth, useUser } from '@clerk/nextjs';
import axios from 'axios';
import { fetchCart, clearCart } from '@/lib/features/cart/cartSlice';

const OrderSummary = ({ totalPrice, items }) => {
    const { user } = useUser();
    const { getToken } = useAuth();
    const dispatch = useDispatch();
    const router = useRouter();

    const currency = process.env.NEXT_PUBLIC_CURRENCY_SYMBOL || '₦';
    const addressList = useSelector(state => state.address.list);

    const [paymentMethod, setPaymentMethod] = useState('PAYSTACK');
    const [selectedAddress, setSelectedAddress] = useState(null);
    const [showAddressModal, setShowAddressModal] = useState(false);
    const [couponCodeInput, setCouponCodeInput] = useState('');
    const [coupon, setCoupon] = useState('');
    const [loading, setLoading] = useState(false);
    const [contactPhone, setContactPhone] = useState('');

    useEffect(() => {
        setContactPhone(selectedAddress?.phone || '');
    }, [selectedAddress]);

    // 1. Determine shipping fee based on user plan (Clerk publicMetadata or plan status)
    // const isPlusUser = user?.publicMetadata?.plan === 'plus'; 

    // 2. Calculate discount and final total cleanly
    const discountAmount = coupon ? (coupon.discount / 100) * totalPrice : 0;
    const finalTotal = totalPrice - discountAmount;

    const handleCouponCode = async (event) => {
        event.preventDefault();
        try {
            if (!user) return toast.error('Please login to apply coupon');
            const token = await getToken();
            const { data } = await axios.post('/api/coupon', { code: couponCodeInput }, { 
                headers: { Authorization: `Bearer ${token}` }
            });
            setCoupon(data.coupon);
            toast.success('Coupon applied successfully');
        } catch (error) {
            toast.error(error?.response?.data?.error || error.message);
        }
    };

    const handlePlaceOrder = async (e) => {
        e.preventDefault();
        if (loading) return;

        try {
            if (!user) return toast.error('Please login to place order');
            if (!selectedAddress) return toast.error('Please select an address to place order');

            const phoneDigits = contactPhone.replace(/\D/g, '');

            if (
                !/^[+()\d\s.-]+$/.test(contactPhone.trim()) ||
                phoneDigits.length < 10 ||
                phoneDigits.length > 15
            ) {
                return toast.error('Please enter a valid contact phone number');
            }

            setLoading(true);
            const token = await getToken();
            const orderData = {
                addressId: selectedAddress.id,
                contactPhone: contactPhone.trim(),
                paymentMethod,
                items,
                totalAmount: Number(finalTotal),
                ...(coupon && { couponCode: coupon.code })
            };

            const res = await axios.post('/api/orders', orderData, {
                headers: { Authorization: `Bearer ${token}` }
            });

            if (paymentMethod === 'PAYSTACK') {
                const session = res.data.paystackSession;
                if (!session || !session.access_code) {
                    throw new Error('Failed to provision secure Paystack authorization codes');
                }

                const { default: PaystackPop } = await import('@paystack/inline-js');
                const popup = new PaystackPop();

                popup.resumeTransaction(session.access_code, {
                    onSuccess: async (transaction) => {
                        const toastId = toast.loading('Confirming your payment...');
                        try {
                            const freshToken = await getToken();
                            const reference = transaction?.reference || session.reference;

                            await axios.post(
                                '/api/orders/verify',
                                { reference },
                                { headers: { Authorization: `Bearer ${freshToken}` } }
                            );

                            toast.success('Payment verified! Order placed.', { id: toastId });
                            dispatch(clearCart());
                            setLoading(false);
                            router.push('/orders');
                            router.refresh();
                        } catch (verifyError) {
                            toast.error(
                                verifyError?.response?.data?.error ||
                                'Payment received, syncing order status...',
                                { id: toastId }
                            );
                            dispatch(clearCart());
                            setLoading(false);
                            router.push('/orders');
                            router.refresh();
                        }
                    },
                    onCancel: () => {
                        toast.error("Transaction window closed. Items are safely saved in your cart.");
                        setLoading(false);
                    },
                    onError: (error) => {
                        toast.error(`Paystack Error: ${error.message}`);
                        setLoading(false);
                    }
                });

            } else {
                toast.success(res.data.message || 'Order Placed!');
                dispatch(clearCart());
                setLoading(false);
                router.push('/orders');
                router.refresh();
            }
        } catch (error) {
            setLoading(false);
            toast.error(error?.response?.data?.error || error.message);
        }
    };

    return (
        <div className='w-full max-w-lg lg:max-w-[340px] bg-slate-50/30 border border-slate-200 text-slate-500 text-sm rounded-xl p-7'>
            <h2 className='text-xl font-medium text-slate-600'>Payment Summary</h2>
            <p className='text-slate-400 text-xs my-4'>Payment Method</p>
            
            <div className='flex gap-2 items-center mt-1'>
                <input type="radio" id="PAYSTACK" name='payment' onChange={() => setPaymentMethod('PAYSTACK')} checked={paymentMethod === 'PAYSTACK'} disabled={loading} className='accent-gray-500' />
                <label htmlFor="PAYSTACK" className='cursor-pointer'>Pay with Paystack</label>
            </div>
            
            <div className='my-4 py-4 border-y border-slate-200 text-slate-400'>
                <p>Address</p>
                {selectedAddress ? (
                    <div className='flex gap-2 items-center'>
                        <p>{selectedAddress.name}, {selectedAddress.city}, {selectedAddress.state}, {selectedAddress.zip}</p>
                        <SquarePenIcon onClick={() => !loading && setSelectedAddress(null)} className={`cursor-pointer ${loading ? 'opacity-30 pointer-events-none' : ''}`} size={18} />
                    </div>
                ) : (
                    <div>
                        {addressList.length > 0 && (
                            <select disabled={loading} className='border border-slate-400 p-2 w-full my-3 outline-none rounded bg-white' onChange={(e) => setSelectedAddress(addressList[e.target.value])} >
                                <option value="">Select Address</option>
                                {addressList.map((address, index) => (
                                    <option key={index} value={index}>{address.name}, {address.city}, {address.state}, {address.zip}</option>
                                ))}
                            </select>
                        )}
                        <button disabled={loading} className='flex items-center gap-1 text-amber-600 mt-1 disabled:opacity-40' onClick={() => setShowAddressModal(true)} >Add Address <PlusIcon size={18} /></button>
                    </div>
                )}
            </div>

            <div className="my-4">
                <label className="block mb-2 text-slate-500">
                    Contact Phone Number
                </label>

                <input 
                    type="tel"
                    required
                    disabled={loading || !selectedAddress} 
                    placeholder="Enter your phone number" 
                    className="border border-slate-300 p-2 w-full my-3 outline-none rounded bg-white"
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                />

                <p className="text-xs text-slate-400 mt-1">
                    We will contact you on this number to arrange delivery. Please ensure it is accurate and reachable.
                </p>
            </div>
            
            <div className='pb-4 border-b border-slate-200'>
                <div className='flex justify-between'>
                    <div className='flex flex-col gap-1 text-slate-400'>
                        <p>Subtotal:</p>
                        {coupon && <p>Coupon:</p>}
                    </div>
                    <div className='flex flex-col gap-1 font-medium text-right'>
                        <p>{currency}{totalPrice.toLocaleString()}</p>
                        {coupon && <p>{`-${currency}${discountAmount.toLocaleString()}`}</p>}
                    </div>
                </div>
                {!coupon ? (
                    <form onSubmit={e => toast.promise(handleCouponCode(e), { loading: 'Checking Coupon...' })} className='flex justify-center gap-3 mt-3'>
                        <input disabled={loading} onChange={(e) => setCouponCodeInput(e.target.value)} value={couponCodeInput} type="text" placeholder='Coupon Code' className='border border-slate-400 p-1.5 rounded w-full outline-none bg-white' />
                        <button disabled={loading} className='bg-amber-500 text-white px-3 rounded hover:bg-amber-600 active:scale-95 transition-all disabled:opacity-40'>Apply</button>
                    </form>
                ) : (
                    <div className='w-full flex items-center justify-center gap-2 text-xs mt-2'>
                        <p>Code: <span className='font-semibold ml-1'>{coupon.code.toUpperCase()}</span></p>
                        <p>{coupon.description}</p>
                        <XIcon size={18} onClick={() => !loading && setCoupon('')} className={`hover:text-red-700 transition cursor-pointer ${loading ? 'opacity-30 pointer-events-none' : ''}`} />
                    </div>
                )}
            </div>
            
            <div className='flex justify-between py-4'>
                <p className='font-medium text-slate-700'>Total:</p>
                <p className='font-semibold text-right text-slate-800 text-base'>
                    {currency}{finalTotal.toLocaleString()}
                </p>
            </div>
            
            <button
                onClick={handlePlaceOrder}
                disabled={loading || items.length === 0}
                className={`w-full text-white py-2.5 rounded active:scale-95 transition-all disabled:opacity-50 font-medium cursor-pointer ${
                    paymentMethod === 'PAYSTACK' && !loading ? 'bg-green-500 hover:bg-teal-700' : 'bg-amber-500 hover:bg-slate-900'
                }`}
            >
                {loading ? "Processing..." : paymentMethod === 'PAYSTACK' ? "Pay with Paystack" : "Place Order"}
            </button>

            {showAddressModal && (
                <AddressModal setShowAddressModal={setShowAddressModal} />
            )}

        </div>
    );
};

export default OrderSummary;