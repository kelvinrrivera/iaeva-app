import { computeChannelAvailability, type ShopChannelFlags } from './invitation-service';
import { invitationStatus, invitationUrl } from './invitation-shared';

export function serializeInvitation(
    inv: {
        id: string; code: string; name: string | null; phone: string | null; email: string | null; role: string;
        isUsed: boolean; revokedAt: Date | null; expiresAt: Date | null; lastChannel: string | null; lastSentAt: Date | null; createdAt: Date;
    },
    baseUrl: string,
    flags: ShopChannelFlags,
) {
    return {
        id: inv.id,
        name: inv.name,
        phone: inv.phone,
        email: inv.email,
        role: inv.role,
        status: invitationStatus(inv),
        expiresAt: inv.expiresAt,
        lastChannel: inv.lastChannel,
        lastSentAt: inv.lastSentAt,
        createdAt: inv.createdAt,
        url: invitationUrl(baseUrl, inv.code),
        channels: computeChannelAvailability(inv, flags),
    };
}
