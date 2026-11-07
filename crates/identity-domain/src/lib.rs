use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Organization {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub parent_id: Option<Uuid>,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Role {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub name: String,
    pub permissions: HashSet<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Scope {
    Local,
    Subtree,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoleAssignment {
    pub user_id: Uuid,
    pub role_id: Uuid,
    pub organization_id: Uuid,
    pub scope: Scope,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Realm {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub name: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct User {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub username: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Membership {
    pub tenant_id: Uuid,
    pub user_id: Uuid,
    pub organization_id: Uuid,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuthClient {
    pub id: Uuid,
    pub realm_id: Uuid,
    pub client_id: String,
    pub redirect_uris: Vec<String>,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Group {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub parent_id: Option<Uuid>,
    pub name: String,
}

/// Members of `group_id` and of every descendant group receive this role at the organization.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GroupRoleAssignment {
    pub group_id: Uuid,
    pub role_id: Uuid,
    pub organization_id: Uuid,
    pub scope: Scope,
}

/// Permission required to delegate role assignments within one's own organizational reach.
pub const DELEGATE_PERMISSION: &str = "admin:roles:assign";

#[derive(Default)]
pub struct Store {
    pub organizations: HashMap<Uuid, Organization>,
    pub roles: HashMap<Uuid, Role>,
    pub assignments: Vec<RoleAssignment>,
    pub realms: HashMap<Uuid, Realm>,
    pub users: HashMap<Uuid, User>,
    pub memberships: Vec<Membership>,
    pub clients: HashMap<Uuid, OAuthClient>,
    pub groups: HashMap<Uuid, Group>,
    /// (group_id, user_id)
    pub group_members: HashSet<(Uuid, Uuid)>,
    pub group_assignments: Vec<GroupRoleAssignment>,
    /// Composite role -> directly included child roles.
    pub role_composites: HashMap<Uuid, HashSet<Uuid>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DomainError {
    NotFound,
    InvalidParent,
    CrossTenant,
    EmptyName,
    Cycle,
    Conflict,
    InvalidInput,
    Forbidden,
}

impl Store {
    pub fn create_org(
        &mut self,
        tenant_id: Uuid,
        parent_id: Option<Uuid>,
        name: String,
    ) -> Result<Organization, DomainError> {
        if name.trim().is_empty() {
            return Err(DomainError::EmptyName);
        }
        if let Some(parent) = parent_id {
            let existing = self
                .organizations
                .get(&parent)
                .ok_or(DomainError::InvalidParent)?;
            if existing.tenant_id != tenant_id {
                return Err(DomainError::CrossTenant);
            }
        }
        let org = Organization {
            id: Uuid::new_v4(),
            tenant_id,
            parent_id,
            name,
        };
        self.organizations.insert(org.id, org.clone());
        Ok(org)
    }

    pub fn move_org(
        &mut self,
        tenant_id: Uuid,
        org_id: Uuid,
        new_parent: Option<Uuid>,
    ) -> Result<(), DomainError> {
        let original = self
            .organizations
            .get(&org_id)
            .ok_or(DomainError::NotFound)?;
        if original.tenant_id != tenant_id {
            return Err(DomainError::CrossTenant);
        }
        if let Some(pid) = new_parent {
            let parent = self
                .organizations
                .get(&pid)
                .ok_or(DomainError::InvalidParent)?;
            if parent.tenant_id != tenant_id {
                return Err(DomainError::CrossTenant);
            }
            if self.descends_from(pid, org_id) {
                return Err(DomainError::Cycle);
            }
        }
        self.organizations
            .get_mut(&org_id)
            .ok_or(DomainError::NotFound)?
            .parent_id = new_parent;
        Ok(())
    }

    pub fn create_user(&mut self, tenant_id: Uuid, username: String) -> Result<User, DomainError> {
        let name = username.trim();
        if name.is_empty() {
            return Err(DomainError::EmptyName);
        }
        if self
            .users
            .values()
            .any(|u| u.tenant_id == tenant_id && u.username.eq_ignore_ascii_case(name))
        {
            return Err(DomainError::Conflict);
        }
        let user = User {
            id: Uuid::new_v4(),
            tenant_id,
            username: name.to_owned(),
            enabled: true,
        };
        self.users.insert(user.id, user.clone());
        Ok(user)
    }

    pub fn add_membership(
        &mut self,
        tenant_id: Uuid,
        user_id: Uuid,
        organization_id: Uuid,
    ) -> Result<Membership, DomainError> {
        let user = self.users.get(&user_id).ok_or(DomainError::NotFound)?;
        let org = self
            .organizations
            .get(&organization_id)
            .ok_or(DomainError::NotFound)?;
        if user.tenant_id != tenant_id || org.tenant_id != tenant_id {
            return Err(DomainError::CrossTenant);
        }
        if self
            .memberships
            .iter()
            .any(|m| m.user_id == user_id && m.organization_id == organization_id)
        {
            return Err(DomainError::Conflict);
        }
        let membership = Membership {
            tenant_id,
            user_id,
            organization_id,
            active: true,
        };
        self.memberships.push(membership.clone());
        Ok(membership)
    }

    /// Membership must exist at the assigned organization. Never infer membership solely from ancestry.
    pub fn assign_role_checked(&mut self, assignment: RoleAssignment) -> Result<(), DomainError> {
        let org = self
            .organizations
            .get(&assignment.organization_id)
            .ok_or(DomainError::NotFound)?;
        let role = self
            .roles
            .get(&assignment.role_id)
            .ok_or(DomainError::NotFound)?;
        let user = self
            .users
            .get(&assignment.user_id)
            .ok_or(DomainError::NotFound)?;
        if org.tenant_id != role.tenant_id || org.tenant_id != user.tenant_id {
            return Err(DomainError::CrossTenant);
        }
        if !user.enabled
            || !self.memberships.iter().any(|m| {
                m.tenant_id == user.tenant_id
                    && m.user_id == user.id
                    && m.organization_id == org.id
                    && m.active
            })
        {
            return Err(DomainError::InvalidInput);
        }
        if self.assignments.iter().any(|a| {
            a.user_id == assignment.user_id
                && a.role_id == assignment.role_id
                && a.organization_id == assignment.organization_id
                && a.scope == assignment.scope
        }) {
            return Err(DomainError::Conflict);
        }
        self.assignments.push(assignment);
        Ok(())
    }

    fn descends_from(&self, child: Uuid, ancestor: Uuid) -> bool {
        let mut cursor = Some(child);
        let mut seen = HashSet::new();
        while let Some(id) = cursor {
            if !seen.insert(id) {
                return false;
            } // defensive protection against corrupt cycles
            if id == ancestor {
                return true;
            }
            cursor = self.organizations.get(&id).and_then(|o| o.parent_id);
        }
        false
    }

    fn group_descends_from(&self, child: Uuid, ancestor: Uuid) -> bool {
        let mut cursor = Some(child);
        let mut seen = HashSet::new();
        while let Some(id) = cursor {
            if !seen.insert(id) {
                return false;
            }
            if id == ancestor {
                return true;
            }
            cursor = self.groups.get(&id).and_then(|g| g.parent_id);
        }
        false
    }

    fn role_in_tenant(&self, tenant: Uuid, role: Uuid) -> Result<&Role, DomainError> {
        let role = self.roles.get(&role).ok_or(DomainError::NotFound)?;
        if role.tenant_id != tenant {
            return Err(DomainError::CrossTenant);
        }
        Ok(role)
    }

    pub fn create_group(
        &mut self,
        tenant_id: Uuid,
        parent_id: Option<Uuid>,
        name: String,
    ) -> Result<Group, DomainError> {
        if name.trim().is_empty() {
            return Err(DomainError::EmptyName);
        }
        if let Some(parent) = parent_id {
            let existing = self.groups.get(&parent).ok_or(DomainError::InvalidParent)?;
            if existing.tenant_id != tenant_id {
                return Err(DomainError::CrossTenant);
            }
        }
        let group = Group {
            id: Uuid::new_v4(),
            tenant_id,
            parent_id,
            name,
        };
        self.groups.insert(group.id, group.clone());
        Ok(group)
    }

    pub fn move_group(
        &mut self,
        tenant_id: Uuid,
        group_id: Uuid,
        new_parent: Option<Uuid>,
    ) -> Result<(), DomainError> {
        let group = self.groups.get(&group_id).ok_or(DomainError::NotFound)?;
        if group.tenant_id != tenant_id {
            return Err(DomainError::CrossTenant);
        }
        if let Some(pid) = new_parent {
            let parent = self.groups.get(&pid).ok_or(DomainError::InvalidParent)?;
            if parent.tenant_id != tenant_id {
                return Err(DomainError::CrossTenant);
            }
            if self.group_descends_from(pid, group_id) {
                return Err(DomainError::Cycle);
            }
        }
        self.groups
            .get_mut(&group_id)
            .ok_or(DomainError::NotFound)?
            .parent_id = new_parent;
        Ok(())
    }

    pub fn add_group_member(
        &mut self,
        tenant_id: Uuid,
        group_id: Uuid,
        user_id: Uuid,
    ) -> Result<(), DomainError> {
        let group = self.groups.get(&group_id).ok_or(DomainError::NotFound)?;
        let user = self.users.get(&user_id).ok_or(DomainError::NotFound)?;
        if group.tenant_id != tenant_id || user.tenant_id != tenant_id {
            return Err(DomainError::CrossTenant);
        }
        if !self.group_members.insert((group_id, user_id)) {
            return Err(DomainError::Conflict);
        }
        Ok(())
    }

    pub fn assign_group_role(
        &mut self,
        tenant_id: Uuid,
        assignment: GroupRoleAssignment,
    ) -> Result<(), DomainError> {
        let group = self
            .groups
            .get(&assignment.group_id)
            .ok_or(DomainError::NotFound)?;
        let org = self
            .organizations
            .get(&assignment.organization_id)
            .ok_or(DomainError::NotFound)?;
        let role = self.role_in_tenant(tenant_id, assignment.role_id)?;
        if group.tenant_id != tenant_id || org.tenant_id != tenant_id || role.tenant_id != tenant_id
        {
            return Err(DomainError::CrossTenant);
        }
        self.group_assignments.push(assignment);
        Ok(())
    }

    /// Adds `child` to the composite `role`. Rejects self-reference and cycles.
    pub fn add_composite(
        &mut self,
        tenant_id: Uuid,
        role: Uuid,
        child: Uuid,
    ) -> Result<(), DomainError> {
        self.role_in_tenant(tenant_id, role)?;
        self.role_in_tenant(tenant_id, child)?;
        if role == child || self.expanded_roles(child).contains(&role) {
            return Err(DomainError::Cycle);
        }
        self.role_composites.entry(role).or_default().insert(child);
        Ok(())
    }

    /// The role itself plus every transitively composed child role.
    pub fn expanded_roles(&self, role: Uuid) -> HashSet<Uuid> {
        let mut seen = HashSet::new();
        let mut stack = vec![role];
        while let Some(id) = stack.pop() {
            if seen.insert(id)
                && let Some(children) = self.role_composites.get(&id)
            {
                stack.extend(children.iter().copied());
            }
        }
        seen
    }

    pub fn role_permissions(&self, tenant: Uuid, role: Uuid) -> HashSet<String> {
        self.expanded_roles(role)
            .into_iter()
            .filter_map(|id| self.roles.get(&id))
            .filter(|r| r.tenant_id == tenant)
            .flat_map(|r| r.permissions.iter().cloned())
            .collect()
    }

    /// Effective permissions of `user` at `org`, mapped to whether the grant also reaches the
    /// whole subtree below `org`. Direct grants require active membership at the source
    /// organization; group grants apply to members of the group or any descendant group.
    pub fn effective_permissions(
        &self,
        tenant: Uuid,
        user: Uuid,
        org: Uuid,
    ) -> HashMap<String, bool> {
        let mut out: HashMap<String, bool> = HashMap::new();
        let Some(target) = self.organizations.get(&org) else {
            return out;
        };
        if target.tenant_id != tenant
            || !self
                .users
                .get(&user)
                .is_some_and(|u| u.enabled && u.tenant_id == tenant)
        {
            return out;
        }
        let direct = self
            .assignments
            .iter()
            .filter(|a| a.user_id == user)
            .filter(|a| {
                self.memberships.iter().any(|m| {
                    m.tenant_id == tenant
                        && m.user_id == user
                        && m.organization_id == a.organization_id
                        && m.active
                })
            })
            .map(|a| (a.role_id, a.organization_id, a.scope));
        let via_groups = self
            .group_assignments
            .iter()
            .filter(|ga| {
                self.groups
                    .get(&ga.group_id)
                    .is_some_and(|g| g.tenant_id == tenant)
                    && self.group_members.iter().any(|(gid, uid)| {
                        *uid == user && self.group_descends_from(*gid, ga.group_id)
                    })
            })
            .map(|ga| (ga.role_id, ga.organization_id, ga.scope));
        for (role, source, scope) in direct.chain(via_groups) {
            if !self
                .organizations
                .get(&source)
                .is_some_and(|o| o.tenant_id == tenant)
            {
                continue;
            }
            let reaches = match scope {
                Scope::Local => source == org,
                Scope::Subtree => self.descends_from(org, source),
            };
            if !reaches {
                continue;
            }
            for permission in self.role_permissions(tenant, role) {
                let subtree = out.entry(permission).or_insert(false);
                *subtree |= scope == Scope::Subtree;
            }
        }
        out
    }

    pub fn can(&self, tenant: Uuid, user: Uuid, org: Uuid, permission: &str) -> bool {
        self.effective_permissions(tenant, user, org)
            .contains_key(permission)
    }

    /// `caller` assigns a role within their own reach: they must hold [`DELEGATE_PERMISSION`] at
    /// the organization, may only grant permissions they hold there, and need subtree reach for
    /// a subtree-scoped assignment.
    pub fn delegate_assign(
        &mut self,
        tenant: Uuid,
        caller: Uuid,
        assignment: RoleAssignment,
    ) -> Result<(), DomainError> {
        let held = self.effective_permissions(tenant, caller, assignment.organization_id);
        let subtree = assignment.scope == Scope::Subtree;
        let holds = |p: &str| held.get(p).is_some_and(|s| !subtree || *s);
        if !holds(DELEGATE_PERMISSION) {
            return Err(DomainError::Forbidden);
        }
        self.role_in_tenant(tenant, assignment.role_id)
            .map_err(|_| DomainError::Forbidden)?;
        if !self
            .role_permissions(tenant, assignment.role_id)
            .iter()
            .all(|p| holds(p))
        {
            return Err(DomainError::Forbidden);
        }
        self.assign_role_checked(assignment)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn deep_org_roles_are_scoped_and_cross_tenant_denied() {
        let mut db = Store::default();
        let tenant = Uuid::new_v4();
        let another = Uuid::new_v4();
        let user = Uuid::new_v4();
        let root = db.create_org(tenant, None, "Root".into()).unwrap();
        db.users.insert(
            user,
            User {
                id: user,
                tenant_id: tenant,
                username: "tester".into(),
                enabled: true,
            },
        );
        let a = db.create_org(tenant, Some(root.id), "A".into()).unwrap();
        let b = db.create_org(tenant, Some(a.id), "B".into()).unwrap();
        let other = db.create_org(another, None, "Other".into()).unwrap();
        assert_eq!(
            db.create_org(another, Some(root.id), "bad".into())
                .unwrap_err(),
            DomainError::CrossTenant
        );
        db.add_membership(tenant, user, a.id).unwrap();
        let role = Role {
            id: Uuid::new_v4(),
            tenant_id: tenant,
            name: "reader".into(),
            permissions: ["documents:read".into()].into_iter().collect(),
        };
        db.roles.insert(role.id, role.clone());
        db.assignments.push(RoleAssignment {
            user_id: user,
            role_id: role.id,
            organization_id: a.id,
            scope: Scope::Subtree,
        });
        assert!(db.can(tenant, user, b.id, "documents:read"));
        assert!(!db.can(tenant, user, root.id, "documents:read"));
        assert!(!db.can(tenant, user, other.id, "documents:read"));
        assert!(!db.can(another, user, b.id, "documents:read"));
        assert!(!db.can(tenant, user, b.id, "documents:delete"));
    }
    #[test]
    fn local_role_does_not_inherit() {
        let mut db = Store::default();
        let t = Uuid::new_v4();
        let u = Uuid::new_v4();
        let a = db.create_org(t, None, "A".into()).unwrap();
        let b = db.create_org(t, Some(a.id), "B".into()).unwrap();
        db.users.insert(
            u,
            User {
                id: u,
                tenant_id: t,
                username: "user".into(),
                enabled: true,
            },
        );
        db.add_membership(t, u, a.id).unwrap();
        let r = Role {
            id: Uuid::new_v4(),
            tenant_id: t,
            name: "viewer".into(),
            permissions: ["org:read".into()].into_iter().collect(),
        };
        db.roles.insert(r.id, r.clone());
        db.assignments.push(RoleAssignment {
            user_id: u,
            role_id: r.id,
            organization_id: a.id,
            scope: Scope::Local,
        });
        assert!(db.can(t, u, a.id, "org:read"));
        assert!(!db.can(t, u, b.id, "org:read"));
    }
}

#[cfg(test)]
mod extended_tests {
    use super::*;
    #[test]
    fn reparent_rejects_cycles_and_cross_tenant() {
        let mut s = Store::default();
        let t = Uuid::new_v4();
        let t2 = Uuid::new_v4();
        let a = s.create_org(t, None, "A".into()).unwrap();
        let b = s.create_org(t, Some(a.id), "B".into()).unwrap();
        let other = s.create_org(t2, None, "Other".into()).unwrap();
        assert_eq!(s.move_org(t, a.id, Some(b.id)), Err(DomainError::Cycle));
        assert_eq!(
            s.move_org(t, b.id, Some(other.id)),
            Err(DomainError::CrossTenant)
        );
        assert_eq!(s.organizations.get(&a.id).unwrap().parent_id, None);
    }
    #[test]
    fn revoked_membership_and_disabled_user_deny_access() {
        let mut s = Store::default();
        let t = Uuid::new_v4();
        let org = s.create_org(t, None, "A".into()).unwrap();
        let u = s.create_user(t, "alice".into()).unwrap();
        s.add_membership(t, u.id, org.id).unwrap();
        let r = Role {
            id: Uuid::new_v4(),
            tenant_id: t,
            name: "reader".into(),
            permissions: ["read".into()].into_iter().collect(),
        };
        s.roles.insert(r.id, r.clone());
        s.assign_role_checked(RoleAssignment {
            user_id: u.id,
            role_id: r.id,
            organization_id: org.id,
            scope: Scope::Local,
        })
        .unwrap();
        assert!(s.can(t, u.id, org.id, "read"));
        s.memberships[0].active = false;
        assert!(!s.can(t, u.id, org.id, "read"));
        s.memberships[0].active = true;
        s.users.get_mut(&u.id).unwrap().enabled = false;
        assert!(!s.can(t, u.id, org.id, "read"));
    }
}

#[cfg(test)]
mod authorization {
    use super::*;

    fn role(s: &mut Store, tenant: Uuid, perms: &[&str]) -> Uuid {
        let r = Role {
            id: Uuid::new_v4(),
            tenant_id: tenant,
            name: "r".into(),
            permissions: perms.iter().map(|p| p.to_string()).collect(),
        };
        s.roles.insert(r.id, r.clone());
        r.id
    }

    /// Five-level organization chain root -> l1 -> l2 -> l3 -> l4.
    fn chain(s: &mut Store, t: Uuid) -> Vec<Uuid> {
        let mut ids = vec![s.create_org(t, None, "root".into()).unwrap().id];
        for i in 1..5 {
            let parent = *ids.last().unwrap();
            ids.push(s.create_org(t, Some(parent), format!("l{i}")).unwrap().id);
        }
        ids
    }

    #[test]
    fn group_cycles_and_cross_tenant_parents_are_rejected() {
        let mut s = Store::default();
        let (t, t2) = (Uuid::new_v4(), Uuid::new_v4());
        let a = s.create_group(t, None, "a".into()).unwrap();
        let b = s.create_group(t, Some(a.id), "b".into()).unwrap();
        let c = s.create_group(t, Some(b.id), "c".into()).unwrap();
        let other = s.create_group(t2, None, "x".into()).unwrap();
        assert_eq!(s.move_group(t, a.id, Some(c.id)), Err(DomainError::Cycle));
        assert_eq!(s.move_group(t, a.id, Some(a.id)), Err(DomainError::Cycle));
        assert_eq!(
            s.move_group(t, b.id, Some(other.id)),
            Err(DomainError::CrossTenant)
        );
        assert_eq!(
            s.create_group(t2, Some(a.id), "bad".into()).unwrap_err(),
            DomainError::CrossTenant
        );
        assert_eq!(s.groups[&a.id].parent_id, None);
    }

    #[test]
    fn composite_roles_expand_transitively_and_reject_cycles() {
        let mut s = Store::default();
        let (t, t2) = (Uuid::new_v4(), Uuid::new_v4());
        let read = role(&mut s, t, &["doc:read"]);
        let write = role(&mut s, t, &["doc:write"]);
        let admin = role(&mut s, t, &["doc:admin"]);
        let foreign = role(&mut s, t2, &["foreign"]);
        s.add_composite(t, write, read).unwrap();
        s.add_composite(t, admin, write).unwrap();
        let perms = s.role_permissions(t, admin);
        assert!(
            ["doc:read", "doc:write", "doc:admin"]
                .iter()
                .all(|p| perms.contains(*p))
        );
        assert_eq!(s.add_composite(t, read, admin), Err(DomainError::Cycle));
        assert_eq!(s.add_composite(t, read, read), Err(DomainError::Cycle));
        assert_eq!(
            s.add_composite(t, admin, foreign),
            Err(DomainError::CrossTenant)
        );
        assert!(!s.role_permissions(t, read).contains("doc:write"));
    }

    #[test]
    fn nested_group_members_inherit_org_scoped_roles_through_n_levels() {
        let mut s = Store::default();
        let t = Uuid::new_v4();
        let orgs = chain(&mut s, t);
        let parent = s.create_group(t, None, "eng".into()).unwrap();
        let child = s
            .create_group(t, Some(parent.id), "backend".into())
            .unwrap();
        let user = s.create_user(t, "u".into()).unwrap();
        let outsider = s.create_user(t, "o".into()).unwrap();
        s.add_group_member(t, child.id, user.id).unwrap();
        let reader = role(&mut s, t, &["doc:read"]);
        let editor = role(&mut s, t, &["doc:write"]);
        s.add_composite(t, editor, reader).unwrap();
        s.assign_group_role(
            t,
            GroupRoleAssignment {
                group_id: parent.id,
                role_id: editor,
                organization_id: orgs[1],
                scope: Scope::Subtree,
            },
        )
        .unwrap();
        for org in &orgs[1..] {
            assert!(s.can(t, user.id, *org, "doc:read"));
            assert!(s.can(t, user.id, *org, "doc:write"));
        }
        assert!(!s.can(t, user.id, orgs[0], "doc:read"));
        assert!(!s.can(t, outsider.id, orgs[4], "doc:read"));
        // Membership in the parent group does not grant roles mapped only to the child group.
        let child_only = role(&mut s, t, &["deploy"]);
        s.assign_group_role(
            t,
            GroupRoleAssignment {
                group_id: child.id,
                role_id: child_only,
                organization_id: orgs[2],
                scope: Scope::Local,
            },
        )
        .unwrap();
        s.add_group_member(t, parent.id, outsider.id).unwrap();
        assert!(s.can(t, user.id, orgs[2], "deploy"));
        assert!(!s.can(t, user.id, orgs[3], "deploy"));
        assert!(!s.can(t, outsider.id, orgs[2], "deploy"));
        assert!(s.can(t, outsider.id, orgs[4], "doc:read"));
        s.users.get_mut(&user.id).unwrap().enabled = false;
        assert!(!s.can(t, user.id, orgs[4], "doc:read"));
    }

    #[test]
    fn cross_tenant_group_mappings_are_rejected() {
        let mut s = Store::default();
        let (t, t2) = (Uuid::new_v4(), Uuid::new_v4());
        let org = s.create_org(t, None, "a".into()).unwrap();
        let g = s.create_group(t, None, "g".into()).unwrap();
        let foreign_user = s.create_user(t2, "f".into()).unwrap();
        let foreign_role = role(&mut s, t2, &["x"]);
        assert_eq!(
            s.add_group_member(t, g.id, foreign_user.id),
            Err(DomainError::CrossTenant)
        );
        assert_eq!(
            s.assign_group_role(
                t,
                GroupRoleAssignment {
                    group_id: g.id,
                    role_id: foreign_role,
                    organization_id: org.id,
                    scope: Scope::Local,
                }
            ),
            Err(DomainError::CrossTenant)
        );
    }

    #[test]
    fn delegated_admin_is_bounded_by_reach_and_held_permissions() {
        let mut s = Store::default();
        let t = Uuid::new_v4();
        let orgs = chain(&mut s, t);
        let admin = s.create_user(t, "admin".into()).unwrap();
        let target = s.create_user(t, "target".into()).unwrap();
        for org in &orgs {
            s.add_membership(t, target.id, *org).unwrap();
        }
        s.add_membership(t, admin.id, orgs[2]).unwrap();
        let delegate = role(&mut s, t, &[DELEGATE_PERMISSION, "doc:read"]);
        s.assign_role_checked(RoleAssignment {
            user_id: admin.id,
            role_id: delegate,
            organization_id: orgs[2],
            scope: Scope::Subtree,
        })
        .unwrap();
        let reader = role(&mut s, t, &["doc:read"]);
        let superuser = role(&mut s, t, &["doc:read", "billing:write"]);
        let escalating = role(&mut s, t, &[]);
        s.add_composite(t, escalating, superuser).unwrap();
        let grant = |org: Uuid, role_id: Uuid, scope: Scope| RoleAssignment {
            user_id: target.id,
            role_id,
            organization_id: org,
            scope,
        };
        s.delegate_assign(t, admin.id, grant(orgs[4], reader, Scope::Subtree))
            .unwrap();
        assert!(s.can(t, target.id, orgs[4], "doc:read"));
        // Outside the delegated subtree.
        assert_eq!(
            s.delegate_assign(t, admin.id, grant(orgs[1], reader, Scope::Local)),
            Err(DomainError::Forbidden)
        );
        // Permission the delegated admin does not hold, directly or through a composite.
        assert_eq!(
            s.delegate_assign(t, admin.id, grant(orgs[3], superuser, Scope::Local)),
            Err(DomainError::Forbidden)
        );
        assert_eq!(
            s.delegate_assign(t, admin.id, grant(orgs[3], escalating, Scope::Local)),
            Err(DomainError::Forbidden)
        );
        // A user without the delegate permission cannot assign anything.
        assert_eq!(
            s.delegate_assign(t, target.id, grant(orgs[4], reader, Scope::Local)),
            Err(DomainError::Forbidden)
        );
        assert!(!s.can(t, target.id, orgs[3], "billing:write"));
    }

    #[test]
    fn local_delegation_cannot_grant_subtree_scope() {
        let mut s = Store::default();
        let t = Uuid::new_v4();
        let orgs = chain(&mut s, t);
        let admin = s.create_user(t, "admin".into()).unwrap();
        let target = s.create_user(t, "target".into()).unwrap();
        s.add_membership(t, admin.id, orgs[1]).unwrap();
        s.add_membership(t, target.id, orgs[1]).unwrap();
        let delegate = role(&mut s, t, &[DELEGATE_PERMISSION, "doc:read"]);
        s.assign_role_checked(RoleAssignment {
            user_id: admin.id,
            role_id: delegate,
            organization_id: orgs[1],
            scope: Scope::Local,
        })
        .unwrap();
        let reader = role(&mut s, t, &["doc:read"]);
        let grant = |scope| RoleAssignment {
            user_id: target.id,
            role_id: reader,
            organization_id: orgs[1],
            scope,
        };
        assert_eq!(
            s.delegate_assign(t, admin.id, grant(Scope::Subtree)),
            Err(DomainError::Forbidden)
        );
        s.delegate_assign(t, admin.id, grant(Scope::Local)).unwrap();
        assert!(!s.can(t, target.id, orgs[2], "doc:read"));
    }
}
