import { repo } from '@/server/repo';
import { AnalyticsSummary, AgentAction, Campaign, Order, Customer } from '@/types';

export class CommerceAnalyticsRepository {
  public static async getAnalytics(): Promise<AnalyticsSummary> {
    return repo.getAnalytics();
  }

  public static async getOrders(): Promise<Order[]> {
    return repo.getOrders();
  }

  public static async getAgentActions(): Promise<AgentAction[]> {
    return repo.getActions();
  }

  public static async getCampaigns(): Promise<Campaign[]> {
    return repo.getCampaigns();
  }

  public static async getCustomers(): Promise<Customer[]> {
    return repo.getCustomers();
  }

  public static async getAbandonedCarts(): Promise<Array<{ customerId: string; cartValue: number; reason: string }>> {
    const customers = await this.getCustomers();
    const failed = customers.filter((c) => c.hasFailedPayment);

    return failed.map((c) => ({
      customerId: c.id,
      cartValue: c.failedPaymentAmount || 2000,
      reason: 'Payment failed / checkout timeout signal',
    }));
  }
}
